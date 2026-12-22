package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
)

// Portable evaluation of the exact trained PyTorch/CatBoost weights.
// No retraining, random prediction, or substitution by stored forecasts occurs.
type Tensor struct {
	Shape []int     `json:"shape"`
	Data  []float64 `json:"data"`
}

type PortableModel struct {
	Name    string            `json:"name"`
	Seed    int               `json:"seed"`
	Weights map[string]Tensor `json:"weights"`
}

type CatSplit struct {
	Border    float64 `json:"border"`
	Feature   int     `json:"float_feature_index"`
	SplitType string  `json:"split_type"`
}

type CatTree struct {
	LeafValues []float64  `json:"leaf_values"`
	Splits     []CatSplit `json:"splits"`
}

type CatModel struct {
	Trees        []CatTree       `json:"oblivious_trees"`
	ScaleAndBias json.RawMessage `json:"scale_and_bias"`
}

type InferenceService struct {
	Networks map[string]PortableModel
	Cat      CatModel
	CatScale float64
	CatBias  []float64
	Mean     []float64
	Std      []float64
	YMean    float64
	YStd     float64
}

type ScalerJSON struct {
	XMean []float64 `json:"x_mean"`
	XStd  []float64 `json:"x_std"`
	YMean float64   `json:"y_mean"`
	YStd  float64   `json:"y_std"`
}

var modelList = []string{"TCN", "CatBoost", "Transformer", "LSTM", "BiLSTM"}
var featureList = []string{
	"pm25_avg", "temperature_2m", "relative_humidity_2m", "precipitation",
	"wind_speed_10m", "surface_pressure", "boundary_layer_height", "wind_u", "wind_v",
	"is_weekend", "month_sin", "month_cos", "hour_sin", "hour_cos",
}

func loadInference() (*InferenceService, error) {
	s := &InferenceService{Networks: make(map[string]PortableModel)}
	var scaler ScalerJSON
	if err := loadJSON("assets/research/dataset_audit.json", &scaler); err != nil {
		return nil, err
	}
	s.Mean, s.Std, s.YMean, s.YStd = scaler.XMean, scaler.XStd, scaler.YMean, scaler.YStd
	if len(s.Mean) != 14 || len(s.Std) != 14 {
		return nil, errors.New("bộ chuẩn hóa thiếu 14 thuộc tính")
	}
	for _, name := range modelList {
		if name == "CatBoost" {
			continue
		}
		var m PortableModel
		if err := loadJSON("assets/models/"+name+".json", &m); err != nil {
			return nil, err
		}
		if m.Name != name || m.Seed != 2026 {
			return nil, fmt.Errorf("sai định danh checkpoint %s", name)
		}
		s.Networks[name] = m
	}
	if err := loadJSON("assets/models/CatBoost.json", &s.Cat); err != nil {
		return nil, err
	}
	var scaleAndBias []json.RawMessage
	if err := json.Unmarshal(s.Cat.ScaleAndBias, &scaleAndBias); err != nil {
		return nil, err
	}
	if len(scaleAndBias) != 2 {
		return nil, errors.New("thiếu scale/bias của CatBoost")
	}
	if err := json.Unmarshal(scaleAndBias[0], &s.CatScale); err != nil {
		return nil, err
	}
	if err := json.Unmarshal(scaleAndBias[1], &s.CatBias); err != nil {
		return nil, err
	}
	if len(s.CatBias) != 6 {
		return nil, errors.New("đầu ra CatBoost không có sáu giá trị")
	}
	return s, nil
}

func (s *InferenceService) normalize(raw [][]float64) ([][]float64, error) {
	if len(raw) != 48 {
		return nil, errors.New("cần đúng 48 giờ liên tục")
	}
	out := make([][]float64, 48)
	for t := range raw {
		if len(raw[t]) != 14 {
			return nil, fmt.Errorf("giờ %d phải có 14 thuộc tính", t)
		}
		out[t] = make([]float64, 14)
		for j, x := range raw[t] {
			if math.IsNaN(x) || math.IsInf(x, 0) {
				return nil, errors.New("dữ liệu chứa NaN/Inf")
			}
			// Match PyTorch input's NumPy float32 normalization semantics.
			out[t][j] = float64((float32(x) - float32(s.Mean[j])) / float32(s.Std[j]))
		}
	}
	return out, nil
}

func (s *InferenceService) Predict(name string, raw [][]float64) ([]float64, error) {
	x, err := s.normalize(raw)
	if err != nil {
		return nil, err
	}
	var normalized []float64
	switch name {
	case "CatBoost":
		return s.predictCatBoost(x), nil
	case "LSTM", "BiLSTM":
		normalized = s.predictLSTM(s.Networks[name], x, name == "BiLSTM")
	case "TCN":
		normalized = s.predictTCN(s.Networks[name], x)
	case "Transformer":
		normalized = s.predictTransformer(s.Networks[name], x)
	default:
		return nil, fmt.Errorf("mô hình %q không hợp lệ", name)
	}
	if len(normalized) != 6 {
		return nil, errors.New("mô hình không trả về sáu giá trị")
	}
	pred := make([]float64, 6)
	for i, v := range normalized {
		pred[i] = s.YMean + s.YStd*v
		if math.IsNaN(pred[i]) || math.IsInf(pred[i], 0) {
			return nil, errors.New("dự báo không hữu hạn")
		}
	}
	return pred, nil
}

func (s *InferenceService) predictCatBoost(x [][]float64) []float64 {
	flat := make([]float64, 0, 48*14)
	for _, row := range x {
		flat = append(flat, row...)
	}
	prediction := append([]float64(nil), s.CatBias...)
	for _, tree := range s.Cat.Trees {
		leaf := 0
		for bit, split := range tree.Splits {
			if split.Feature >= 0 && split.Feature < len(flat) && flat[split.Feature] > split.Border {
				leaf |= 1 << bit
			}
		}
		for h := 0; h < 6; h++ {
			prediction[h] += s.CatScale * tree.LeafValues[leaf*6+h]
		}
	}
	return prediction
}

func tensor(m PortableModel, key string) Tensor {
	v, ok := m.Weights[key]
	if !ok {
		panic("thiếu tensor đã huấn luyện: " + m.Name + "/" + key)
	}
	return v
}

func dense(inputs []float64, weight Tensor, bias Tensor) []float64 {
	nout, nin := weight.Shape[0], weight.Shape[1]
	if nin != len(inputs) {
		panic(fmt.Sprintf("linear mismatch %d <> %d", nin, len(inputs)))
	}
	y := make([]float64, nout)
	for o := 0; o < nout; o++ {
		z := bias.Data[o]
		for i, v := range inputs {
			z += weight.Data[o*nin+i] * v
		}
		y[o] = z
	}
	return y
}

func logistic(z float64) float64 { return 1 / (1 + math.Exp(-z)) }

func lstmDirection(m PortableModel, x [][]float64, suffix string, reverse bool) []float64 {
	wi := tensor(m, "encoder.weight_ih_l0"+suffix)
	wh := tensor(m, "encoder.weight_hh_l0"+suffix)
	bi := tensor(m, "encoder.bias_ih_l0"+suffix)
	bh := tensor(m, "encoder.bias_hh_l0"+suffix)
	hidden := wh.Shape[1]
	gates := hidden * 4
	fdim := wi.Shape[1]
	h, c := make([]float64, hidden), make([]float64, hidden)
	for tt := 0; tt < len(x); tt++ {
		t := tt
		if reverse {
			t = len(x) - 1 - tt
		}
		g := make([]float64, gates)
		for j := 0; j < gates; j++ {
			z := bi.Data[j] + bh.Data[j]
			ix := j * fdim
			for k := 0; k < fdim; k++ {
				z += wi.Data[ix+k] * x[t][k]
			}
			hx := j * hidden
			for k := 0; k < hidden; k++ {
				z += wh.Data[hx+k] * h[k]
			}
			g[j] = z
		}
		newH := make([]float64, hidden)
		for j := 0; j < hidden; j++ {
			input := logistic(g[j])
			forget := logistic(g[hidden+j])
			candidate := math.Tanh(g[2*hidden+j])
			output := logistic(g[3*hidden+j])
			c[j] = forget*c[j] + input*candidate
			newH[j] = output * math.Tanh(c[j])
		}
		h = newH
	}
	return h
}

func (s *InferenceService) predictLSTM(m PortableModel, x [][]float64, bidirectional bool) []float64 {
	z := lstmDirection(m, x, "", false)
	if bidirectional {
		z = append(z, lstmDirection(m, x, "_reverse", true)...)
	}
	return dense(z, tensor(m, "head.weight"), tensor(m, "head.bias"))
}

func causalConvolve(x [][]float64, weight Tensor, bias Tensor, dilation int) [][]float64 {
	out, in, kernel := weight.Shape[0], weight.Shape[1], weight.Shape[2]
	tmax := len(x)
	result := make([][]float64, tmax)
	for t := 0; t < tmax; t++ {
		z := make([]float64, out)
		for o := 0; o < out; o++ {
			sum := bias.Data[o]
			for i := 0; i < in; i++ {
				kbase := (o*in + i) * kernel
				for k := 0; k < kernel; k++ {
					src := t - (kernel-1-k)*dilation
					if src >= 0 {
						sum += weight.Data[kbase+k] * x[src][i]
					}
				}
			}
			if sum < 0 {
				sum = 0
			}
			z[o] = sum
		}
		result[t] = z
	}
	return result
}

func (s *InferenceService) predictTCN(m PortableModel, x [][]float64) []float64 {
	z := x
	for b := 0; b < 4; b++ {
		prefix := "encoder." + strconv.Itoa(b) + "."
		a := causalConvolve(z, tensor(m, prefix+"layers.0.conv.weight"), tensor(m, prefix+"layers.0.conv.bias"), 1<<b)
		a = causalConvolve(a, tensor(m, prefix+"layers.3.conv.weight"), tensor(m, prefix+"layers.3.conv.bias"), 1<<b)
		for t := range z {
			if b == 0 {
				skip := tensor(m, prefix+"skip.weight")
				skipBias := tensor(m, prefix+"skip.bias")
				for o := 0; o < 64; o++ {
					value := skipBias.Data[o]
					for i := 0; i < 14; i++ {
						value += skip.Data[o*14+i] * z[t][i]
					}
					a[t][o] += value
				}
			} else {
				for o := 0; o < 64; o++ {
					a[t][o] += z[t][o]
				}
			}
		}
		z = a
	}
	return dense(z[len(z)-1], tensor(m, "head.weight"), tensor(m, "head.bias"))
}

func layerNorm(z []float64, w Tensor, b Tensor) []float64 {
	mean := 0.0
	for _, v := range z {
		mean += v
	}
	mean /= float64(len(z))
	variance := 0.0
	for _, v := range z {
		variance += (v - mean) * (v - mean)
	}
	variance /= float64(len(z))
	scale := 1 / math.Sqrt(variance+1e-5)
	out := make([]float64, len(z))
	for j, v := range z {
		out[j] = (v-mean)*scale*w.Data[j] + b.Data[j]
	}
	return out
}

func (s *InferenceService) predictTransformer(m PortableModel, x [][]float64) []float64 {
	tmax := len(x)
	const hidden = 64
	const heads = 4
	const headDim = 16
	z := make([][]float64, tmax)
	for t, row := range x {
		z[t] = dense(row, tensor(m, "embedding.weight"), tensor(m, "embedding.bias"))
		for j := 0; j < hidden/2; j++ {
			angle := float64(t) * math.Exp(float64(2*j)*(-math.Log(10000.0)/float64(hidden)))
			z[t][2*j] += math.Sin(angle)
			z[t][2*j+1] += math.Cos(angle)
		}
	}
	for l := 0; l < 2; l++ {
		prefix := "encoder.layers." + strconv.Itoa(l) + "."
		wqkv := tensor(m, prefix+"self_attn.in_proj_weight")
		bqkv := tensor(m, prefix+"self_attn.in_proj_bias")
		q, k, v := make([][]float64, tmax), make([][]float64, tmax), make([][]float64, tmax)
		for t := 0; t < tmax; t++ {
			joined := dense(z[t], wqkv, bqkv)
			q[t] = joined[0:hidden]
			k[t] = joined[hidden : 2*hidden]
			v[t] = joined[2*hidden : 3*hidden]
		}
		next := make([][]float64, tmax)
		for t := 0; t < tmax; t++ {
			attention := make([]float64, hidden)
			for head := 0; head < heads; head++ {
				scores := make([]float64, tmax)
				maxScore := math.Inf(-1)
				for j := 0; j < tmax; j++ {
					dot := 0.0
					for u := 0; u < headDim; u++ {
						idx := head*headDim + u
						dot += q[t][idx] * k[j][idx]
					}
					scores[j] = dot / math.Sqrt(headDim)
					if scores[j] > maxScore {
						maxScore = scores[j]
					}
				}
				norm := 0.0
				for j := 0; j < tmax; j++ {
					scores[j] = math.Exp(scores[j] - maxScore)
					norm += scores[j]
				}
				for j := 0; j < tmax; j++ {
					probability := scores[j] / norm
					for u := 0; u < headDim; u++ {
						idx := head*headDim + u
						attention[idx] += probability * v[j][idx]
					}
				}
			}
			atn := dense(attention, tensor(m, prefix+"self_attn.out_proj.weight"), tensor(m, prefix+"self_attn.out_proj.bias"))
			for j := 0; j < hidden; j++ {
				atn[j] += z[t][j]
			}
			atn = layerNorm(atn, tensor(m, prefix+"norm1.weight"), tensor(m, prefix+"norm1.bias"))
			ff := dense(atn, tensor(m, prefix+"linear1.weight"), tensor(m, prefix+"linear1.bias"))
			for j := range ff {
				if ff[j] < 0 {
					ff[j] = 0
				}
			}
			ff = dense(ff, tensor(m, prefix+"linear2.weight"), tensor(m, prefix+"linear2.bias"))
			for j := 0; j < hidden; j++ {
				ff[j] += atn[j]
			}
			next[t] = layerNorm(ff, tensor(m, prefix+"norm2.weight"), tensor(m, prefix+"norm2.bias"))
		}
		z = next
	}
	return dense(z[tmax-1], tensor(m, "head.weight"), tensor(m, "head.bias"))
}

func validateModelName(name string) error {
	for _, x := range modelList {
		if x == name {
			return nil
		}
	}
	return errors.New("mô hình không hợp lệ: " + strings.TrimSpace(name))
}
