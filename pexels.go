package main

// Ảnh TP.HCM từ Pexels (giấy phép Pexels: dùng miễn phí, không bắt buộc ghi nguồn).
// Danh sách ảnh được chọn sẵn theo buổi trong ngày. Khi có mạng, AERIS tải ảnh về
// thư mục _ANH_PEXELS cạnh AERIS.exe; những lần sau dùng ảnh đã lưu, không cần mạng.

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type cityPhoto struct {
	ID      string `json:"id"`
	Daypart string `json:"daypart"`
	Title   string `json:"title"`
	Page    string `json:"page"`
}

var cityPhotos = []cityPhoto{
	// buổi sáng
	{"27537365", "morning", "Bình minh trên sông Sài Gòn", "thanh-ph-binh-minh-hoang-hon-n-c-27537365"},
	{"20576984", "morning", "Đường phố rợp bóng cây nhìn từ trên cao", "thanh-ph-d-ng-d-i-qu-d-i-20576984"},
	{"25651816", "morning", "Tòa Bitexco bên sông Sài Gòn", "d-ng-chan-tr-i-cac-toa-nha-toa-nha-ch-c-tr-i-con-song-25651816"},
	{"8464898", "morning", "Landmark 81 và khu nhà cao tầng", "m-c-n-c-d-ng-chan-tr-i-cac-toa-nha-8464898"},
	// buổi trưa
	{"9243167", "noon", "Trung tâm thành phố dưới trời xanh", "thanh-ph-nhi-u-may-d-ng-chan-tr-i-tr-i-xanh-9243167"},
	{"13782951", "noon", "Nhà cao tầng ven sông giữa trưa", "thanh-ph-toa-nha-ch-c-tr-i-thanh-th-trung-tam-thanh-ph-13782951"},
	{"27375656", "noon", "Phố cũ và tòa nhà mới", "thanh-ph-d-ng-ph-d-ng-chan-tr-i-toa-nha-27375656"},
	{"11273090", "noon", "Đỉnh tháp Landmark 81", "thanh-ph-d-ng-chan-tr-i-thanh-th-c-nh-quan-thanh-ph-11273090"},
	{"10146765", "noon", "Tòa Bitexco và sông Sài Gòn", "toa-nha-thanh-ph-g-n-song-10146765"},
	// buổi chiều
	{"33101042", "afternoon", "Landmark 81 lúc hoàng hôn", "d-ng-chan-tr-i-tuy-t-d-p-c-a-thanh-ph-h-chi-minh-luc-hoang-hon-33101042"},
	{"12429899", "afternoon", "Thành phố lên đèn lúc hoàng hôn", "thanh-ph-d-ng-chan-tr-i-toa-nha-ch-c-tr-i-hoang-hon-12429899"},
	// buổi tối
	{"38283539", "night", "Toàn cảnh thành phố về đêm", "toan-c-nh-thanh-ph-h-chi-minh-hi-n-d-i-v-dem-38283539"},
	{"32755076", "night", "Vệt sáng tàu thuyền trên sông đêm", "c-nh-dem-tuy-t-d-p-c-a-thanh-ph-h-chi-minh-32755076"},
	{"32445533", "night", "Đường chân trời phản chiếu mặt sông", "d-ng-chan-tr-i-dem-c-a-thanh-ph-h-chi-minh-vi-t-nam-32445533"},
	{"31098878", "night", "Ánh đèn thành phố trên mặt nước", "d-ng-chan-tr-i-soi-d-ng-c-a-thanh-ph-h-chi-minh-vao-ban-dem-31098878"},
	{"30103214", "night", "Thành phố rực rỡ về đêm", "khung-c-nh-do-th-r-c-r-v-dem-30103214"},
	{"32445530", "night", "Nhà cao tầng soi bóng sông Sài Gòn", "d-ng-chan-tr-i-soi-d-ng-c-a-thanh-ph-h-chi-minh-vao-ban-dem-32445530"},
	{"24424038", "night", "Bờ sông lên đèn", "thanh-ph-m-c-dem-toa-nha-ch-c-tr-i-24424038"},
	{"15399466", "night", "Đường chân trời lấp lánh", "thanh-ph-toa-nha-ch-c-tr-i-thanh-th-c-nh-quan-thanh-ph-15399466"},
	{"37919516", "night", "Landmark 81 soi bóng trên sông", "khung-c-nh-thanh-ph-h-chi-minh-r-c-r-v-dem-37919516"},
}

const photoCacheFolder = "_ANH_PEXELS"

var photosDisabled = false
var photoImageBase = envOr("AERIS_PHOTO_BASE", "https://images.pexels.com/photos/")
var photoClient = &http.Client{Timeout: 40 * time.Second}

func envOr(k, d string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return d
}

func photoURL(id string) string {
	return fmt.Sprintf("%s%s/pexels-photo-%s.jpeg?auto=compress&cs=tinysrgb&w=1920", photoImageBase, id, id)
}

var photoDirOnce sync.Once
var photoDirValue string

// photoDir: thư mục lưu ảnh, ưu tiên cạnh AERIS.exe, nếu không ghi được thì dùng thư mục đệm của người dùng.
func photoDir() string {
	photoDirOnce.Do(func() {
		cands := []string{}
		if exe, err := os.Executable(); err == nil {
			cands = append(cands, filepath.Join(filepath.Dir(exe), photoCacheFolder))
		}
		if d, err := os.UserCacheDir(); err == nil {
			cands = append(cands, filepath.Join(d, "AERIS", photoCacheFolder))
		}
		for _, c := range cands {
			if os.MkdirAll(c, 0o755) != nil {
				continue
			}
			probe := filepath.Join(c, ".ghi_thu")
			if os.WriteFile(probe, []byte("ok"), 0o644) == nil {
				_ = os.Remove(probe)
				photoDirValue = c
				return
			}
		}
	})
	return photoDirValue
}

func findPhoto(id string) *cityPhoto {
	for i := range cityPhotos {
		if cityPhotos[i].ID == id {
			return &cityPhotos[i]
		}
	}
	return nil
}

func cachedPath(id string) string {
	dir := photoDir()
	if dir == "" {
		return ""
	}
	p := filepath.Join(dir, id+".jpg")
	if st, err := os.Stat(p); err == nil && st.Size() > 0 {
		return p
	}
	return ""
}

var photoLocks sync.Map

func ensurePhoto(id string) (string, error) {
	if p := cachedPath(id); p != "" {
		return p, nil
	}
	if photosDisabled {
		return "", fmt.Errorf("đã tắt tải ảnh")
	}
	dir := photoDir()
	if dir == "" {
		return "", fmt.Errorf("không có thư mục lưu ảnh")
	}
	mu, _ := photoLocks.LoadOrStore(id, &sync.Mutex{})
	mu.(*sync.Mutex).Lock()
	defer mu.(*sync.Mutex).Unlock()
	if p := cachedPath(id); p != "" {
		return p, nil
	}
	req, err := http.NewRequest("GET", photoURL(id), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (AERIS-HCMC local dashboard)")
	resp, err := photoClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("máy chủ ảnh trả về %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 15<<20))
	if err != nil || len(data) < 2048 || http.DetectContentType(data) != "image/jpeg" {
		return "", fmt.Errorf("ảnh không hợp lệ")
	}
	p := filepath.Join(dir, id+".jpg")
	if err := os.WriteFile(p+".tmp", data, 0o644); err != nil {
		return "", err
	}
	if err := os.Rename(p+".tmp", p); err != nil {
		return "", err
	}
	return p, nil
}

// startPhotos tải sẵn toàn bộ ảnh ở chế độ nền (2 ảnh cùng lúc) để lần sau dùng không cần mạng.
func startPhotos() {
	if photosDisabled {
		return
	}
	go func() {
		sem := make(chan struct{}, 2)
		var wg sync.WaitGroup
		// Download today's daypart first so the hero image becomes available promptly.
		todayHour := time.Now().In(time.FixedZone("UTC+7", 7*3600)).Hour()
		scene := "night"
		if todayHour >= 5 && todayHour < 11 {
			scene = "morning"
		} else if todayHour >= 11 && todayHour < 15 {
			scene = "noon"
		} else if todayHour >= 15 && todayHour < 18 {
			scene = "afternoon"
		}
		ordered := make([]cityPhoto, 0, len(cityPhotos))
		for _, ph := range cityPhotos {
			if ph.Daypart == scene {
				ordered = append(ordered, ph)
			}
		}
		for _, ph := range cityPhotos {
			if ph.Daypart != scene {
				ordered = append(ordered, ph)
			}
		}
		for _, ph := range ordered {
			wg.Add(1)
			sem <- struct{}{}
			go func(id string) {
				defer wg.Done()
				defer func() { <-sem }()
				_, _ = ensurePhoto(id)
			}(ph.ID)
		}
		wg.Wait()
	}()
}

// photosHandler trả danh sách ảnh; "ready" cho biết ảnh đã có trên máy.
func photosHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	out := make([]map[string]any, 0, len(cityPhotos))
	for _, ph := range cityPhotos {
		ready := cachedPath(ph.ID) != ""
		if photosDisabled && !ready {
			continue
		}
		out = append(out, map[string]any{
			"src": "/photo/" + ph.ID + ".jpg", "daypart": ph.Daypart, "title": ph.Title,
			"page": "https://www.pexels.com/vi-vn/anh/" + ph.Page + "/", "ready": ready,
		})
	}
	respondJSON(w, map[string]any{"photos": out, "source": "Pexels"})
}

func photoHandler(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/photo/"), ".jpg")
	if findPhoto(id) == nil {
		http.NotFound(w, r)
		return
	}
	p, err := ensurePhoto(id)
	if err != nil {
		http.Error(w, "chưa tải được ảnh", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "max-age=86400")
	http.ServeFile(w, r, p)
}
