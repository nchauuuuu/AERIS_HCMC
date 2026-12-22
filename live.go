package main

// Live adapter: hourly CAMS global composition estimates via Open-Meteo and
// Open-Meteo forecast meteorology. These are modeled gridded inputs, never
// station observations. The already-trained models are not retrained here.
import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

type meteoHourly struct {
	Time      []string   `json:"time"`
	PM25      []*float64 `json:"pm2_5"`
	PM10      []*float64 `json:"pm10"`
	USAQI     []*float64 `json:"us_aqi"`
	CO        []*float64 `json:"carbon_monoxide"`
	NO2       []*float64 `json:"nitrogen_dioxide"`
	SO2       []*float64 `json:"sulphur_dioxide"`
	Ozone     []*float64 `json:"ozone"`
	UV        []*float64 `json:"uv_index"`
	Temp      []*float64 `json:"temperature_2m"`
	Humidity  []*float64 `json:"relative_humidity_2m"`
	Rain      []*float64 `json:"precipitation"`
	Wind      []*float64 `json:"wind_speed_10m"`
	Direction []*float64 `json:"wind_direction_10m"`
	Pressure  []*float64 `json:"surface_pressure"`
	PBL       []*float64 `json:"boundary_layer_height"`
}

type meteoResponse struct {
	Hourly meteoHourly `json:"hourly"`
}

type liveRecord struct {
	Timestamp  time.Time
	PM25       float64
	Feature    []float64
	HasWeather bool
	AirQuality map[string]any
	Weather    map[string]any
}

type liveSnapshot struct {
	Origin         time.Time
	History        []Hour
	Observed       []map[string]any
	External       []map[string]any
	Latest         float64
	ModelReady     bool
	CurrentAir     map[string]any
	CurrentWeather map[string]any
}

var liveMu sync.Mutex
var liveValue *liveSnapshot
var liveUntil time.Time
var liveClient = &http.Client{Timeout: 14 * time.Second}

const airQualityURL = "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=10.8231&longitude=106.6297&hourly=pm2_5,pm10,us_aqi,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone,uv_index&past_days=3&forecast_days=2&timezone=Asia%2FHo_Chi_Minh&domains=cams_global"
const meteoURL = "https://api.open-meteo.com/v1/forecast?latitude=10.8231&longitude=106.6297&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m,surface_pressure,boundary_layer_height&past_days=3&forecast_days=2&wind_speed_unit=ms&timezone=Asia%2FHo_Chi_Minh"

func getJSON(url string, out any) error {
	req, e := http.NewRequest(http.MethodGet, url, nil)
	if e != nil {
		return e
	}
	req.Header.Set("User-Agent", "AERIS-HCMC/1.1 academic-data-client")
	resp, e := liveClient.Do(req)
	if e != nil {
		return e
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("nguồn dữ liệu trả về HTTP %d", resp.StatusCode)
	}
	dec := json.NewDecoder(io.LimitReader(resp.Body, 4<<20))
	if e = dec.Decode(out); e != nil {
		return e
	}
	return nil
}

func num(a []*float64, i int) (float64, bool) {
	if i < 0 || i >= len(a) || a[i] == nil {
		return 0, false
	}
	v := *a[i]
	return v, !math.IsNaN(v) && !math.IsInf(v, 0)
}

// Keep every metric at the same source timestamp as PM2.5.
// Missing values are omitted, not replaced by stale measurements or zeros.
func addAirMetric(dst map[string]any, key string, values []*float64, index int) {
	v, ok := num(values, index)
	if ok && v >= 0 && v <= 100000 {
		dst[key] = round4(v)
	}
}

func parseLiveTime(s string) (time.Time, error) {
	return time.ParseInLocation("2006-01-02T15:04", s, vietnam)
}

func getLiveSnapshot() (*liveSnapshot, error) {
	liveMu.Lock()
	defer liveMu.Unlock()
	if liveValue != nil && time.Now().Before(liveUntil) {
		return liveValue, nil
	}
	airURL := envOr("AERIS_AIR_URL", airQualityURL)
	weatherURL := envOr("AERIS_WEATHER_URL", meteoURL)
	var air, weather meteoResponse
	if e := getJSON(airURL, &air); e != nil {
		return nil, fmt.Errorf("không truy xuất được PM2.5 mới: %w", e)
	}
	if len(air.Hourly.Time) == 0 || len(air.Hourly.PM25) != len(air.Hourly.Time) {
		return nil, errors.New("chuỗi PM2.5 thiếu hoặc không nhất quán")
	}
	// Meteorological availability is independent: the live PM2.5 can still
	// be shown when no complete 48-hour model input can be constructed.
	weatherErr := getJSON(weatherURL, &weather)
	windex := map[string]int{}
	if weatherErr == nil {
		for i, t := range weather.Hourly.Time {
			windex[t] = i
		}
	}
	records := make([]liveRecord, 0, len(air.Hourly.Time))
	nowHour := time.Now().In(vietnam).Truncate(time.Hour)
	for i, t := range air.Hourly.Time {
		ts, e := parseLiveTime(t)
		if e != nil {
			continue
		}
		pm, ok := num(air.Hourly.PM25, i)
		if !ok || pm < 0 || pm > 1000 {
			continue
		}
		rec := liveRecord{Timestamp: ts, PM25: pm}
		rec.AirQuality = map[string]any{"pm2_5": round4(pm)}
		addAirMetric(rec.AirQuality, "pm10", air.Hourly.PM10, i)
		addAirMetric(rec.AirQuality, "us_aqi", air.Hourly.USAQI, i)
		addAirMetric(rec.AirQuality, "carbon_monoxide", air.Hourly.CO, i)
		addAirMetric(rec.AirQuality, "nitrogen_dioxide", air.Hourly.NO2, i)
		addAirMetric(rec.AirQuality, "sulphur_dioxide", air.Hourly.SO2, i)
		addAirMetric(rec.AirQuality, "ozone", air.Hourly.Ozone, i)
		addAirMetric(rec.AirQuality, "uv_index", air.Hourly.UV, i)
		if j, found := windex[t]; found {
			rec.Weather = map[string]any{}
			addAirMetric(rec.Weather, "temperature_c", weather.Hourly.Temp, j)
			addAirMetric(rec.Weather, "humidity_percent", weather.Hourly.Humidity, j)
			addAirMetric(rec.Weather, "precipitation_mm", weather.Hourly.Rain, j)
			if speed, ok := num(weather.Hourly.Wind, j); ok && speed >= 0 && speed <= 200 {
				rec.Weather["wind_kmh"] = round4(speed * 3.6)
			}
			addAirMetric(rec.Weather, "wind_direction_degrees", weather.Hourly.Direction, j)

			temp, ok1 := num(weather.Hourly.Temp, j)
			hum, ok2 := num(weather.Hourly.Humidity, j)
			rain, ok3 := num(weather.Hourly.Rain, j)
			wind, ok4 := num(weather.Hourly.Wind, j)
			direction, ok5 := num(weather.Hourly.Direction, j)
			pressure, ok6 := num(weather.Hourly.Pressure, j)
			pbl, ok7 := num(weather.Hourly.PBL, j)
			if ok1 && ok2 && ok3 && ok4 && ok5 && ok6 && ok7 && wind >= 0 && pbl >= 0 {
				// Stored dataset: UTC-derived cyclical time features and
				// wind components in m/s (matching the historical CSV).
				utc := ts.UTC()
				month := float64(int(utc.Month()))
				hour := float64(utc.Hour())
				theta := direction * math.Pi / 180.0
				u, v := -wind*math.Sin(theta), -wind*math.Cos(theta)
				weekend := 0.0
				if utc.Weekday() == time.Saturday || utc.Weekday() == time.Sunday {
					weekend = 1
				}
				rec.Feature = []float64{pm, temp, hum, rain, wind, pressure, pbl, u, v,
					weekend, math.Sin(2 * math.Pi * month / 12), math.Cos(2 * math.Pi * month / 12),
					math.Sin(2 * math.Pi * hour / 24), math.Cos(2 * math.Pi * hour / 24)}
				rec.HasWeather = true
			}
		}
		records = append(records, rec)
	}
	if len(records) == 0 {
		return nil, errors.New("API không có điểm PM2.5 hợp lệ")
	}
	sort.Slice(records, func(i, j int) bool { return records[i].Timestamp.Before(records[j].Timestamp) })
	origin := -1
	for i := range records {
		if !records[i].Timestamp.After(nowHour) {
			origin = i
		}
	}
	if origin < 0 {
		return nil, errors.New("API không có dữ liệu PM2.5 cho thời điểm hiện tại")
	}
	if time.Since(records[origin].Timestamp) > 9*time.Hour {
		return nil, errors.New("dữ liệu nguồn đã quá cũ (>9 giờ), không hiển thị là hiện tại")
	}
	snapshot := &liveSnapshot{
		Origin: records[origin].Timestamp, Latest: records[origin].PM25,
		CurrentAir: records[origin].AirQuality, CurrentWeather: records[origin].Weather,
	}
	for _, r := range records {
		if r.Timestamp.After(records[origin].Timestamp.Add(-24*time.Hour)) && !r.Timestamp.After(records[origin].Timestamp) {
			snapshot.Observed = append(snapshot.Observed, map[string]any{"t": localISO(r.Timestamp), "pm25": round4(r.PM25)})
		}
		if r.Timestamp.After(records[origin].Timestamp) && !r.Timestamp.After(records[origin].Timestamp.Add(6*time.Hour)) {
			snapshot.External = append(snapshot.External, map[string]any{"t": localISO(r.Timestamp), "pm25": round4(r.PM25)})
		}
	}
	// Complete 48 contiguous hourly vectors required by original model.
	if origin >= 47 {
		tail := records[origin-47 : origin+1]
		complete := true
		for i, r := range tail {
			if !r.HasWeather || (i > 0 && r.Timestamp.Sub(tail[i-1].Timestamp) != time.Hour) {
				complete = false
				break
			}
		}
		if complete {
			for _, r := range tail {
				snapshot.History = append(snapshot.History, Hour{Timestamp: r.Timestamp, Features: r.Feature, PM25: r.PM25})
			}
			snapshot.ModelReady = true
		}
	}
	liveValue = snapshot
	liveUntil = time.Now().Add(25 * time.Minute)
	return snapshot, nil
}

func liveMeta(s *liveSnapshot) map[string]any {
	return map[string]any{
		"status": "ok", "latest": round4(s.Latest), "origin_local": localDisplay(s.Origin),
		"current_air": s.CurrentAir, "current_weather": s.CurrentWeather,
		"origin_utc": s.Origin.UTC().Format(time.RFC3339), "history": s.Observed,
		"external_forecast": s.External, "model_ready": s.ModelReady,
		"source_type": "modeled_gridded_pm25_not_station_observation",
		"source":      "CAMS Global / Open-Meteo", "timezone": "Asia/Ho_Chi_Minh",
		"attribution_url": "https://open-meteo.com/en/docs/air-quality-api",
	}
}

func (a *AppService) liveForecast(model string) (map[string]any, error) {
	s, e := getLiveSnapshot()
	if e != nil {
		return nil, e
	}
	if !s.ModelReady {
		return nil, errors.New("chưa đủ 48 giờ dữ liệu PM2.5 và khí tượng liên tục để chạy mô hình")
	}
	p, e := a.prepare(s.History, s.Origin, model, nil, "live_cams_model_input", nil)
	if e != nil {
		return nil, e
	}
	p["is_live"] = true
	p["source_type"] = "modeled_gridded_pm25_not_station_observation"
	p["input_source"] = "CAMS Global / Open-Meteo (PM2.5 modeled); Open-Meteo (meteorology)"
	p["out_of_domain_warning"] = "Suy luận trên dữ liệu CAMS khác nguồn cảm biến khi huấn luyện; chưa có đánh giá hiệu năng ngoài miền."
	return p, nil
}

func (a *AppService) liveHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		reject(w, 405, "chỉ cho phép GET")
		return
	}
	s, e := getLiveSnapshot()
	if e != nil {
		reject(w, 503, "Không truy cập được dữ liệu PM2.5 mới: "+e.Error())
		return
	}
	p := liveMeta(s)
	if s.ModelReady {
		if forecast, e := a.liveForecast("TCN"); e == nil {
			p["model_forecast"] = forecast
		}
	}
	respondJSON(w, p)
}

func init() {
	// Guard against accidental insecure URL overrides in released builds:
	// overrides are only for deterministic local integration tests.
	for _, key := range []string{"AERIS_AIR_URL", "AERIS_WEATHER_URL"} {
		if value := os.Getenv(key); value != "" && !strings.HasPrefix(value, "http://127.0.0.1:") && !strings.HasPrefix(value, "http://localhost:") && !strings.HasPrefix(value, "https://") {
			panic("invalid live API override: " + key)
		}
	}
}
