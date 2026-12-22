package main

import (
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestLiveMetricsSameTimestamp(t *testing.T) {
	now := time.Now().In(vietnam).Truncate(time.Hour)
	n := 68
	times := make([]string, 0, n)
	pm := make([]float64, 0, n)
	aqi := make([]float64, 0, n)
	pm10 := make([]float64, 0, n)
	gas := make([]float64, 0, n)
	uv := make([]float64, 0, n)
	temp := make([]float64, 0, n)
	humidity := make([]float64, 0, n)
	precip := make([]float64, 0, n)
	wind := make([]float64, 0, n)
	direction := make([]float64, 0, n)
	pressure := make([]float64, 0, n)
	pbl := make([]float64, 0, n)
	for i := 0; i < n; i++ {
		times = append(times, now.Add(time.Duration(i-61)*time.Hour).Format("2006-01-02T15:04"))
		pm = append(pm, 22.0)
		aqi = append(aqi, 75.0)
		pm10 = append(pm10, 35.0)
		gas = append(gas, 17.0)
		uv = append(uv, 2.3)
		temp = append(temp, 29.1)
		humidity = append(humidity, 68)
		precip = append(precip, 0)
		wind = append(wind, 2)
		direction = append(direction, 180)
		pressure = append(pressure, 1009)
		pbl = append(pbl, 1100)
	}
	var air = map[string]any{"hourly": map[string]any{"time": times, "pm2_5": pm, "pm10": pm10, "us_aqi": aqi, "carbon_monoxide": gas, "nitrogen_dioxide": gas, "sulphur_dioxide": gas, "ozone": gas, "uv_index": uv}}
	var weather = map[string]any{"hourly": map[string]any{"time": times, "temperature_2m": temp, "relative_humidity_2m": humidity, "precipitation": precip, "wind_speed_10m": wind, "wind_direction_10m": direction, "surface_pressure": pressure, "boundary_layer_height": pbl}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/air" {
			_ = json.NewEncoder(w).Encode(air)
		} else {
			_ = json.NewEncoder(w).Encode(weather)
		}
	}))
	defer srv.Close()
	t.Setenv("AERIS_AIR_URL", srv.URL+"/air")
	t.Setenv("AERIS_WEATHER_URL", srv.URL+"/weather")
	liveMu.Lock()
	liveValue = nil
	liveUntil = time.Time{}
	liveMu.Unlock()
	s, err := getLiveSnapshot()
	if err != nil {
		t.Fatal(err)
	}
	if !s.ModelReady || len(s.History) != 48 {
		t.Fatalf("expected 48 hours ready, got %d, ready=%v", len(s.History), s.ModelReady)
	}
	if s.CurrentAir["us_aqi"] != 75.0 || s.CurrentAir["pm10"] != 35.0 {
		t.Errorf("wrong air metrics: %#v", s.CurrentAir)
	}
	if s.CurrentWeather["temperature_c"] != 29.1 {
		t.Errorf("wrong weather: %#v", s.CurrentWeather)
	}
	if math.Abs(s.CurrentWeather["wind_kmh"].(float64)-7.2) > 0.0001 {
		t.Errorf("wrong wind conversion: %#v", s.CurrentWeather)
	}
	if !s.Origin.Equal(now) {
		t.Errorf("data timestamp mismatch: %s vs %s", s.Origin, now)
	}
	meta := liveMeta(s)
	if meta["current_air"] == nil || meta["current_weather"] == nil {
		t.Errorf("API response missing metrics")
	}
}
