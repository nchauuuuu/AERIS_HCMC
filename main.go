package main

import (
	"context"
	"embed"
	"encoding/csv"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"math"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
)

//go:embed assets
var bundled embed.FS

func loadJSON(path string, target any) error {
	b, err := bundled.ReadFile(path)
	if err != nil {
		return fmt.Errorf("không đọc được %s: %w", path, err)
	}
	if err := json.Unmarshal(b, target); err != nil {
		return fmt.Errorf("không phân tích được %s: %w", path, err)
	}
	return nil
}

// AERIS runs as a local-only web server. It never transmits uploaded data.
// Both trained model parameters and research data are embedded in AERIS.exe.
type Hour struct {
	Timestamp time.Time
	Features  []float64
	PM25      float64
}

type AppService struct {
	Inference   *InferenceService
	Hours       []Hour
	TestOrigins []int
	Eval        map[string][]Evaluation
}

type Evaluation struct {
	Actual [6]float64
	Pred   [6]float64
}

var vietnam = time.FixedZone("UTC+7", 7*3600)

func parseTime(value string) (time.Time, error) {
	value = strings.TrimSpace(value)
	layouts := []string{time.RFC3339Nano, "2006-01-02 15:04:05-07:00", "2006-01-02 15:04:05.999999-07:00", "2006-01-02 15:04:05Z07:00", "2006-01-02T15:04:05-0700"}
	for _, layout := range layouts {
		if v, err := time.Parse(layout, value); err == nil {
			return v.UTC(), nil
		}
	}
	return time.Time{}, fmt.Errorf("thời gian %q không đúng định dạng ISO 8601 có múi giờ", value)
}

func parseCSV(data []byte) ([]Hour, error) {
	r := csv.NewReader(strings.NewReader(string(data)))
	r.FieldsPerRecord = -1
	header, err := r.Read()
	if err != nil {
		return nil, err
	}
	index := map[string]int{}
	for j, key := range header {
		index[strings.TrimSpace(strings.TrimPrefix(key, "\ufeff"))] = j
	}
	for _, key := range append([]string{"datetime"}, featureList...) {
		if _, ok := index[key]; !ok {
			return nil, fmt.Errorf("CSV thiếu cột %s", key)
		}
	}
	out := []Hour{}
	for {
		record, err := r.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		if len(record) == 0 {
			continue
		}
		if len(record) <= index["datetime"] {
			return nil, errors.New("bản ghi CSV thiếu dấu thời gian")
		}
		ts, err := parseTime(record[index["datetime"]])
		if err != nil {
			return nil, err
		}
		feat := make([]float64, 14)
		for j, key := range featureList {
			k := index[key]
			if k >= len(record) {
				return nil, fmt.Errorf("thiếu giá trị %s", key)
			}
			v, e := strconv.ParseFloat(strings.TrimSpace(record[k]), 64)
			if e != nil || math.IsNaN(v) || math.IsInf(v, 0) {
				return nil, fmt.Errorf("giá trị %s không hợp lệ", key)
			}
			feat[j] = v
		}
		out = append(out, Hour{Timestamp: ts, Features: feat, PM25: feat[0]})
	}
	return out, nil
}

func loadService() (*AppService, error) {
	inference, err := loadInference()
	if err != nil {
		return nil, err
	}
	data, err := bundled.ReadFile("assets/data/pm25_weather_merged.csv")
	if err != nil {
		return nil, err
	}
	hours, err := parseCSV(data)
	if err != nil {
		return nil, err
	}
	if len(hours) != 10409 {
		return nil, fmt.Errorf("số quan trắc không khớp: %d", len(hours))
	}
	var testOrigins []int
	if err := loadJSON("assets/research/test_origins.json", &testOrigins); err != nil {
		return nil, err
	}
	if len(testOrigins) != 1557 {
		return nil, fmt.Errorf("số mẫu test không khớp: %d", len(testOrigins))
	}
	s := &AppService{Inference: inference, Hours: hours, TestOrigins: testOrigins, Eval: map[string][]Evaluation{}}
	for _, name := range modelList {
		csvData, err := bundled.ReadFile("assets/research/pred_test_" + name + ".csv")
		if err != nil {
			return nil, err
		}
		r := csv.NewReader(strings.NewReader(string(csvData)))
		header, err := r.Read()
		if err != nil {
			return nil, err
		}
		idx := map[string]int{}
		for i, h := range header {
			idx[h] = i
		}
		for {
			row, err := r.Read()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return nil, err
			}
			record := Evaluation{}
			for h := 1; h <= 6; h++ {
				rawA, e1 := strconv.ParseFloat(row[idx[fmt.Sprintf("actual_t+%d", h)]], 64)
				rawP, e2 := strconv.ParseFloat(row[idx[fmt.Sprintf("pred_t+%d", h)]], 64)
				if e1 != nil || e2 != nil {
					return nil, errors.New("test dự đoán bị lỗi")
				}
				record.Actual[h-1] = rawA
				record.Pred[h-1] = rawP
			}
			s.Eval[name] = append(s.Eval[name], record)
		}
		if len(s.Eval[name]) != 1557 {
			return nil, fmt.Errorf("model %s thiếu test row", name)
		}
	}
	return s, nil
}

func respondJSON(w http.ResponseWriter, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	if err := json.NewEncoder(w).Encode(data); err != nil {
		log.Printf("JSON encoding: %v", err)
	}
}
func reject(w http.ResponseWriter, code int, msg string) {
	w.WriteHeader(code)
	respondJSON(w, map[string]string{"detail": msg})
}
func qInt(r *http.Request, key string, fallback int) (int, error) {
	s := r.URL.Query().Get(key)
	if s == "" {
		return fallback, nil
	}
	return strconv.Atoi(s)
}
func qFloat(r *http.Request, key string, fallback float64) (float64, error) {
	s := r.URL.Query().Get(key)
	if s == "" {
		return fallback, nil
	}
	return strconv.ParseFloat(s, 64)
}
func localISO(t time.Time) string     { return t.In(vietnam).Format("2006-01-02T15:04:05") }
func localDisplay(t time.Time) string { return t.In(vietnam).Format("02/01/2006 15:04") }
func round4(v float64) float64        { return math.Round(v*10000) / 10000 }

func (a *AppService) prepare(history []Hour, origin time.Time, model string, actual []float64, context string, sampleIndex any) (map[string]any, error) {
	raw := make([][]float64, len(history))
	hist := make([]map[string]any, len(history))
	for i, h := range history {
		raw[i] = h.Features
		hist[i] = map[string]any{"t": localISO(h.Timestamp), "pm25": h.PM25}
	}
	pred, err := a.Inference.Predict(model, raw)
	if err != nil {
		return nil, err
	}
	projected := make([]map[string]any, 6)
	maxPred := math.Inf(-1)
	peakH := 1
	mean := 0.0
	sampleMae := 0.0
	for h, p := range pred {
		var real any
		if actual != nil {
			real = round4(actual[h])
			sampleMae += math.Abs(actual[h] - p)
		}
		if p > maxPred {
			maxPred = p
			peakH = h + 1
		}
		mean += p
		projected[h] = map[string]any{"horizon": h + 1, "t": localISO(origin.Add(time.Duration(h+1) * time.Hour)), "pm25": round4(p), "actual": real}
	}
	var mae any
	if actual != nil {
		mae = round4(sampleMae / 6)
	}
	display := model
	if model == "CatBoost" {
		display = "CatBoost · đối chứng"
	}
	return map[string]any{
		"model": model, "model_display": display, "origin_local": localDisplay(origin), "origin_utc": origin.Format(time.RFC3339),
		"context": context, "history": hist, "forecast": projected, "latest_observation": round4(history[len(history)-1].PM25),
		"mean_prediction": round4(mean / 6), "max_prediction": round4(maxPred), "max_prediction_horizon": peakH,
		"n_history_hours": 48, "is_live": false, "sample_error_mae": mae, "test_sample_index": sampleIndex,
	}, nil
}

func (a *AppService) forecastHandler(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("model")
	if name == "" {
		name = "TCN"
	}
	if err := validateModelName(name); err != nil {
		reject(w, 422, err.Error())
		return
	}
	mode := r.URL.Query().Get("mode")
	if mode == "" {
		mode = "latest"
	}
	idx, e := qInt(r, "sample_index", 1556)
	if e != nil {
		reject(w, 422, "sample_index không phải số nguyên")
		return
	}
	var origin int
	var actual []float64
	var sampleIndex any
	var context string
	switch mode {
	case "live":
		result, err := a.liveForecast(name)
		if err != nil {
			reject(w, 503, err.Error())
			return
		}
		respondJSON(w, result)
		return
	case "latest":
		origin = len(a.Hours) - 1
		context = "latest_historical_snapshot"
	case "test":
		if idx < 0 || idx >= len(a.TestOrigins) {
			reject(w, 422, "chỉ số mẫu kiểm tra nằm ngoài phạm vi")
			return
		}
		origin = a.TestOrigins[idx]
		actual = make([]float64, 6)
		for h := 1; h <= 6; h++ {
			actual[h-1] = a.Hours[origin+h].PM25
		}
		sampleIndex = idx
		context = "held_out_test_replay"
	default:
		reject(w, 422, "chế độ dữ liệu không hợp lệ")
		return
	}
	if origin < 47 {
		reject(w, 422, "không đủ 48 giờ đầu vào")
		return
	}
	history := a.Hours[origin-47 : origin+1]
	for i := 1; i < len(history); i++ {
		if history[i].Timestamp.Sub(history[i-1].Timestamp) != time.Hour {
			reject(w, 422, "cửa sổ 48 giờ không liên tục")
			return
		}
	}
	result, err := a.prepare(history, a.Hours[origin].Timestamp, name, actual, context, sampleIndex)
	if err != nil {
		reject(w, 422, err.Error())
		return
	}
	respondJSON(w, result)
}

func (a *AppService) uploadHandler(w http.ResponseWriter, r *http.Request) {
	model := r.URL.Query().Get("model")
	if model == "" {
		model = "TCN"
	}
	if err := validateModelName(model); err != nil {
		reject(w, 422, err.Error())
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 10_000_000)
	data, err := io.ReadAll(r.Body)
	if err != nil {
		reject(w, 422, "CSV vượt giới hạn 10 MB")
		return
	}
	hours, err := parseCSV(data)
	if err != nil {
		reject(w, 422, err.Error())
		return
	}
	if len(hours) < 48 {
		reject(w, 422, "CSV cần ít nhất 48 quan trắc")
		return
	}
	for i := 1; i < len(hours); i++ {
		if !hours[i].Timestamp.After(hours[i-1].Timestamp) {
			reject(w, 422, "timestamp trong CSV phải tăng liên tục và không trùng")
			return
		}
	}
	history := hours[len(hours)-48:]
	for i := 1; i < len(history); i++ {
		if history[i].Timestamp.Sub(history[i-1].Timestamp) != time.Hour {
			reject(w, 422, "48 bản ghi cuối không liên tục, cách nhau đúng một giờ")
			return
		}
	}
	for _, h := range history {
		if h.Features[9] != 0 && h.Features[9] != 1 {
			reject(w, 422, "is_weekend phải là 0/1")
			return
		}
		for _, j := range []int{10, 11, 12, 13} {
			if math.Abs(h.Features[j]) > 1.001 {
				reject(w, 422, "mã hóa sin/cos ngoài [-1,1]")
				return
			}
		}
	}
	out, err := a.prepare(history, history[47].Timestamp, model, nil, "uploaded_csv", nil)
	if err != nil {
		reject(w, 422, err.Error())
		return
	}
	out["upload_notes"] = "Sử dụng thống kê chuẩn hóa từ tập huấn luyện cố định; quan trắc mới chưa được kiểm định chất lượng hoặc độ lệch phân phối."
	respondJSON(w, out)
}

func (a *AppService) diagnostics(name string, horizon int, threshold float64) (map[string]any, error) {
	if err := validateModelName(name); err != nil {
		return nil, err
	}
	if horizon < 1 || horizon > 6 {
		return nil, errors.New("giờ dự báo phải từ 1 đến 6")
	}
	if math.IsNaN(threshold) || math.IsInf(threshold, 0) || threshold <= 0 || threshold >= 200 {
		return nil, errors.New("ngưỡng phải trong khoảng (0,200) µg/m³")
	}
	data := a.Eval[name]
	n := len(data)
	tn, fp, fn, tp := 0, 0, 0, 0
	positives := 0
	pairs := make([]struct {
		score    float64
		positive bool
	}, 0, n)
	for _, item := range data {
		positive := item.Actual[horizon-1] >= threshold
		pred := item.Pred[horizon-1] >= threshold
		if positive {
			positives++
		}
		if positive && pred {
			tp++
		} else if positive {
			fn++
		} else if pred {
			fp++
		} else {
			tn++
		}
		pairs = append(pairs, struct {
			score    float64
			positive bool
		}{item.Pred[horizon-1], positive})
	}
	acc := float64(tp+tn) / float64(n)
	f1 := 0.0
	if denominator := 2*tp + fp + fn; denominator != 0 {
		f1 = 2 * float64(tp) / float64(denominator)
	}
	mcc := 0.0
	product := float64(tp+fp) * float64(tp+fn) * float64(tn+fp) * float64(tn+fn)
	if product > 0 {
		mcc = float64(tp*tn-fp*fn) / math.Sqrt(product)
	}
	roc := []map[string]float64{}
	pr := []map[string]float64{}
	var auroc, auprc any
	if positives > 0 && positives < n {
		sort.SliceStable(pairs, func(i, j int) bool { return pairs[i].score > pairs[j].score })
		roc = append(roc, map[string]float64{"x": 0, "y": 0})
		pr = append(pr, map[string]float64{"x": 0, "y": 1})
		tpr, fpr := 0.0, 0.0
		ap, auc := 0.0, 0.0
		previousRecall := 0.0
		for i := 0; i < n; {
			j := i
			positivesInGroup := 0
			for j < n && pairs[j].score == pairs[i].score {
				if pairs[j].positive {
					positivesInGroup++
				}
				j++
			}
			tpr += float64(positivesInGroup) / float64(positives)
			fpr += float64((j-i)-positivesInGroup) / float64(n-positives)
			old := roc[len(roc)-1]
			auc += (fpr - old["x"]) * (tpr + old["y"]) / 2
			precision := float64((tpr * float64(positives))) / float64(j)
			recall := tpr
			ap += (recall - previousRecall) * precision
			previousRecall = recall
			roc = append(roc, map[string]float64{"x": fpr, "y": tpr})
			pr = append(pr, map[string]float64{"x": recall, "y": precision})
			i = j
		}
		auroc = auc
		auprc = ap
	}
	return map[string]any{
		"model": name, "horizon": horizon, "threshold_ug_m3": threshold, "classification_is_derived": true,
		"threshold_is_regulatory": false, "n": n, "prevalence": float64(positives) / float64(n),
		"accuracy": acc, "f1": f1, "mcc": mcc, "auroc": auroc, "auprc": auprc,
		"confusion": [][]int{{tn, fp}, {fn, tp}}, "roc": roc, "pr": pr,
	}, nil
}

func (a *AppService) routes(server *http.Server) http.Handler {
	mux := http.NewServeMux()
	staticFS, err := fs.Sub(bundled, "assets/static")
	if err != nil {
		panic(err)
	}
	assetServer := http.StripPrefix("/assets/", http.FileServer(http.FS(staticFS)))
	mux.Handle("/assets/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Không cho trình duyệt giữ bản CSS/JS cũ khi cập nhật giao diện.
		w.Header().Set("Cache-Control", "no-store")
		assetServer.ServeHTTP(w, r)
	}))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		b, _ := bundled.ReadFile("assets/static/index.html")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(b)
	})
	for route, page := range map[string]string{
		"/aqi":        "aqi.html",
		"/nghien-cuu": "nghien-cuu.html",
	} {
		template := page
		mux.HandleFunc(route, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			b, e := bundled.ReadFile("assets/static/" + template)
			if e != nil {
				http.Error(w, "không tìm thấy trang", 500)
				return
			}
			_, _ = w.Write(b)
		})
	}
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		respondJSON(w, map[string]string{"status": "ok", "service": "aeris-hcmc-portable"})
	})
	mux.HandleFunc("/api/shutdown", func(w http.ResponseWriter, r *http.Request) {
		if os.Getenv("PORT") != "" {
    http.Error(w, "Disabled in cloud mode", http.StatusForbidden)
    return
}
		if r.Method != "POST" || r.Header.Get("X-AERIS-Action") != "shutdown" {
			reject(w, 403, "không cho phép dừng máy chủ")
			return
		}
		respondJSON(w, map[string]any{"status": "stopping"})
		go func() { time.Sleep(200 * time.Millisecond); _ = server.Shutdown(context.Background()) }()
	})
	for route, path := range map[string]string{
		"/api/overview": "overview.json", "/api/models": "models.json", "/api/dataset": "dataset.json",
	} {
		name := path
		mux.HandleFunc(route, func(w http.ResponseWriter, r *http.Request) {
			b, e := bundled.ReadFile("assets/research/" + name)
			if e != nil {
				reject(w, 500, "thiếu kết quả nghiên cứu")
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			_, _ = w.Write(b)
		})
	}
	mux.HandleFunc("/api/student", func(w http.ResponseWriter, r *http.Request) {
		data := map[string]any{"student_name": "Nguyễn Lê Ngọc Châu", "student_id": "1150070003", "student_class": "", "supervisor_name": "TS. Dương Thị Thúy Nga", "graduation_year": 2026}
		exePath, err := os.Executable()
		if err == nil {
			p := filepath.Join(filepath.Dir(exePath), "THONG_TIN_SINH_VIEN.json")
			if b, e := os.ReadFile(p); e == nil && len(b) < 16384 {
				var source struct {
					Name       string `json:"student_name"`
					ID         string `json:"student_id"`
					Class      string `json:"student_class"`
					Supervisor string `json:"supervisor_name"`
					Year       int    `json:"graduation_year"`
				}
				if json.Unmarshal(b, &source) == nil {
					if name := strings.TrimSpace(source.Name); name != "" {
						data["student_name"] = name
					}
					data["student_id"] = strings.TrimSpace(source.ID)
					data["student_class"] = strings.TrimSpace(source.Class)
					if sv := strings.TrimSpace(source.Supervisor); sv != "" {
						data["supervisor_name"] = sv
					}
					if source.Year >= 2024 && source.Year <= 2100 {
						data["graduation_year"] = source.Year
					}
				}
			}
		}
		respondJSON(w, data)
	})
	mux.HandleFunc("/api/live", a.liveHandler)
	mux.HandleFunc("/api/photos", photosHandler)
	mux.HandleFunc("/photo/", photoHandler)
	mux.HandleFunc("/api/forecast", a.forecastHandler)
	mux.HandleFunc("/api/forecast/upload", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			reject(w, 405, "cần gửi POST")
			return
		}
		a.uploadHandler(w, r)
	})
	mux.HandleFunc("/api/diagnostics", func(w http.ResponseWriter, r *http.Request) {
		name := r.URL.Query().Get("model")
		if name == "" {
			name = "TCN"
		}
		h, e := qInt(r, "horizon", 1)
		if e != nil {
			reject(w, 422, "horizon không hợp lệ")
			return
		}
		threshold, e := qFloat(r, "threshold", 35)
		if e != nil {
			reject(w, 422, "ngưỡng không hợp lệ")
			return
		}
		result, e := a.diagnostics(name, h, threshold)
		if e != nil {
			reject(w, 422, e.Error())
			return
		}
		respondJSON(w, result)
	})
	mux.HandleFunc("/api/xai", func(w http.ResponseWriter, r *http.Request) {
		h, e := qInt(r, "horizon", 1)
		if e != nil || h < 1 || h > 6 {
			reject(w, 422, "horizon không hợp lệ")
			return
		}
		method := r.URL.Query().Get("method")
		if method == "" {
			method = "IG"
		}
		if method != "IG" && method != "SHAP" {
			reject(w, 422, "chỉ hỗ trợ IG và SHAP")
			return
		}
		b, e := bundled.ReadFile(fmt.Sprintf("assets/research/xai_%s_%d.json", method, h))
		if e != nil {
			reject(w, 500, "không có kết quả XAI")
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, _ = w.Write(b)
	})
	mux.HandleFunc("/api/example-input.csv", func(w http.ResponseWriter, r *http.Request) {
		b, _ := bundled.ReadFile("assets/data/input_template_last_48h.csv")
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", "attachment; filename=pm25_48h_input_template.csv")
		_, _ = w.Write(b)
	})
	return mux
}

func openBrowser(url string) {
	switch runtime.GOOS {
	case "windows":
		_ = exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", url).Start()
	case "darwin":
		_ = exec.Command("open", url).Start()
	default:
		_ = exec.Command("xdg-open", url).Start()
	}
}

func main() {
	noBrowser := flag.Bool("no-browser", false, "Không tự động mở trình duyệt")
	port := flag.Int("port", 8026, "Cổng localhost; tự đổi nếu đang được sử dụng")
	verify := flag.Bool("verify", false, "Kiểm tra mô hình và đối chiếu các điểm dự báo mẫu")
	noOnline := flag.Bool("no-online", false, "Không tải ảnh TP.HCM từ Pexels")
	flag.Parse()
	s, err := loadService()
	if err != nil {
		fmt.Fprintln(os.Stderr, "AERIS: không tải được dữ liệu/mô hình:", err)
		os.Exit(1)
	}
	if *verify {
		if err := verifyReferences(s.Inference); err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		fmt.Println("PASS: 5 models × 5 saved test cases validated")
		return
	}
	photosDisabled = *noOnline
	startPhotos()
	addr := fmt.Sprintf("127.0.0.1:%d", *port)
if cloudPort := os.Getenv("PORT"); cloudPort != "" {
    addr = "0.0.0.0:" + cloudPort
}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		listener, err = net.Listen("tcp", "127.0.0.1:0")
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "AERIS: không thể khởi động localhost:", err)
		os.Exit(1)
	}
	url := "http://" + listener.Addr().String()
	fmt.Println("=================================================")
	fmt.Println(" AERIS | PM2.5 TP.HCM | NGUYEN LE NGOC CHAU")
	fmt.Println(" Giao dien do an tot nghiep - ban 09/11/2026")
	fmt.Println("=================================================")
	fmt.Println(" Website:", url)
	fmt.Println(" Chay hoan toan tren may; khong can Python hay pip.")
	fmt.Println(" Anh TP.HCM (Pexels) tai 1 lan khi co mang, luu o _ANH_PEXELS.")
	fmt.Println(" Du lieu lich su: 19/11/2024 - 22/03/2026 (UTC).")
	fmt.Println(" Dong cua so nay de tat may chu localhost.")
		if !*noBrowser && os.Getenv("PORT") == "" {
		go func() { time.Sleep(600 * time.Millisecond); openBrowser(url) }()
	}
	server := &http.Server{ReadHeaderTimeout: 10 * time.Second, MaxHeaderBytes: 1 << 20}
	server.Handler = s.routes(server)
	if err := server.Serve(listener); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}

func verifyReferences(s *InferenceService) error {
	var samples []struct {
		Index       int                  `json:"index"`
		Raw         [][]float64          `json:"raw"`
		Predictions map[string][]float64 `json:"predictions"`
	}
	if err := loadJSON("assets/research/reference_predictions.json", &samples); err != nil {
		return err
	}
	if len(samples) != 5 {
		return errors.New("thiếu 5 bộ dự báo đối chiếu")
	}
	maxAbsDiff := 0.0
	for _, sample := range samples {
		for name, original := range sample.Predictions {
			got, err := s.Predict(name, sample.Raw)
			if err != nil {
				return err
			}
			for j := range got {
				diff := math.Abs(got[j] - original[j])
				if diff > maxAbsDiff {
					maxAbsDiff = diff
				}
				if diff > 0.015 {
					return fmt.Errorf("lệch mô hình %s sample=%d horizon=%d diff=%g expected=%g got=%g", name, sample.Index, j+1, diff, original[j], got[j])
				}
			}
		}
	}
	fmt.Printf("Max abs difference vs original checkpoints: %.8f ug/m3\n", maxAbsDiff)
	return nil
}
