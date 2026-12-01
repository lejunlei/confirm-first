# TTS 问题日志与诉求（交给另一个模型排查）

## 一、目标

用**本机 GPT-SoVITS** 生成一段 3 分钟内的英文旁白，13 段（`D:\2026\11\window\demo\vo.txt`，共 372 词），每段输出 32 kHz 单声道 wav。

要求：
1. **音色**来自一套英文训练的权重（Verina，v2ProPlus，已下载，见下）
2. **语调（语速/停顿/重音）**最好来自用户自己的录音（`D:\2026\11\window\data\vo\segs13\p01…p13.wav`，按段落切好，每段 3–37 秒）
3. 语速落在 **120–180 词/分**；每段内部不允许出现 >0.8 秒的长静音；总时长 ≤180 秒

## 二、环境（全部在本机，勿改路径）

| 项 | 路径 / 版本 |
|---|---|
| GPT-SoVITS 整合包 | `D:\GPT-SoVITS-v2proplus`（v2ProPlus 版） |
| Python | `D:\GPT-SoVITS-v2proplus\runtime\python.exe`（3.9.13） |
| TTS API | `D:\GPT-SoVITS-v2proplus\tts_app\app.py`（FastAPI，跑在 `127.0.0.1:9881`） |
| 生效配置 | `D:\GPT-SoVITS-v2proplus\tts_app\config.yaml` 的 **`custom:` 段** |
| ffmpeg（可编码） | `D:\vocaliod\bin\ffmpeg.exe`（7.1，含 libx264） |
| ffprobe | `D:\GPT-SoVITS-v2proplus\runtime\ffprobe.exe` |
| 英文权重（用户下载） | `GPT_weights_v2ProPlus\Verina_EN-e10.ckpt`（148 MB）<br>`SoVITS_weights_v2ProPlus\Verina_EN_e8_s1392.pth`（165 MB） |
| Verina 官方英文样例 | `refs\Verina_sample_en.wav`（153.5 s / 32 kHz / 单声道） |
| 从样例剪的 8 秒参考 | `refs\Verina_ref_en_8s.wav`（8.00 s / 32 kHz） |
| 8 秒参考的文本 | 取自模型卡 `assets/sample_en.txt` 首句：<br>`The Atlantic salmon, Salmo salar, isn't just a fish. It's a silvery-scaled icon of North America's rivers and coasts.` |
| 用户录音切好的 13 段 | `D:\2026\11\window\data\vo\segs13\p01.wav … p13.wav` |

## 三、现在的表现（实测）

### 3.1 能跑通的部分

- 服务能起（约 150 秒加载），`POST /tts {"text":"Hello. This is a short test.","text_lang":"en"}` → 2.08 s，**173 词/分，正常**。
- 双参考在类层面可行：`tts.set_ref_audio(prosody)` 之后覆写 `tts.prompt_cache["refer_spec"] = [tts._get_ref_spec(timbre)]`，可让语调与音色来自不同音频。

### 3.2 坏掉的部分（核心问题）

**用 Verina v2ProPlus 权重**（`custom` 段 `version: v2ProPlus`，权重指向上表两文件）时，输出**随机失稳**：

| 输入 | 时长 | 词/分 | 现象 |
|---|---|---|---|
| 34 词整段 | 12.88 s | 158 | 正常 |
| 18 词整段 | 1.96 s | **551** | 明显截断 |
| 20 词整段 | 49.02 s | **24** | 复读/拖长 |
| 5 词句 "The ledger is the product." | 43 s | **7** | 复读 |
| 20 词句 | 3.1 s | 383 | 截断 |

同一批请求里既有截断也有复读，`seed = -1`（每请求随机）。

**用你的录音当语调参考**（v2ProPlus 或 v2 底模都试过）：短句被拉长到 6–17 秒（"Hello." → 6.34 s；8 词的测试句 → 16.82 s），输出里能听到两段话音夹着 1.8–2.2 秒静音。

## 四、已经做过的修复（都保留在文件里，有备份）

`tts_app/app.py` 备份在 `tts_app/app.py.bak-*`：

1. **生成器截断 bug**：原来是 `sr, audio_data = next(tts_pipeline.run(req))`，多句文本只返回第一段 → 输出普遍只有 1.3–1.5 秒。已改为遍历整个生成器并 `np.concatenate`。
2. **`parallel_infer: True` 丢块**：长文本并行推理会丢句子。已改为 `False`。
3. `temperature` 由 1.3 降到 1.0。
4. `TIMBRE_REF` 改为 `refs/Verina_ref_en_8s.wav`；`PROMPT_TEXT` / `PROMPT_LANG` 改为上述英文句子 / `en`。

`tts_app/config.yaml` 备份在 `config.yaml.bak-*`。**当前状态：已回退到 v2 底模**（`s1bert25hz-2kh-…ckpt` + `s2G488k.pth`，`version: v2`）+ Verina 8 秒音色参考。

## 五、我的怀疑（请逐条验证，不要直接采信）

1. **v2ProPlus 需要配套的基础资产**：整合包 `GPT_SoVITS/pretrained_models/` 下只有 v2 的 `chinese-hubert-base`、`chinese-roberta-wwm-ext-large`、`s1bert25hz-2kh…`、`s2G488k/s2D488k`、以及 v3 的 `s1v3.ckpt/s2Gv3.pth`。v2ProPlus 可能要求**不同的 hubert / sv（说话人向量）模型**，缺了就会像上面这样时好时坏。
2. **推理参数不是 Verina 作者的**：`app.py` 里硬编码 `top_k=20, top_p=1, temperature=1.0, repetition_penalty=1.1, sample_steps=32, seed=-1`。作者仓库（`huggingkot/Verina-GPT-SoVITS-v2ProPlus-DPO-EN-JA-ZH`）没写推荐参数，可能需要试 `top_k=5, repetition_penalty=1.35` 等。
3. **跨说话人 prompt 不稳**：把用户的录音当 `prompt_semantic` 来源、音色取另一人，在这个模型上会把输出拉长（GPT 侧可能把 prompt 当成"续写起点"）。
4. **DPO 微调的副作用**：该权重标注为 DPO 版本，可能对 temperature/采样更敏感。

## 六、复现步骤

```powershell
cd D:\GPT-SoVITS-v2proplus
.\runtime\python.exe tts_app\app.py --host 127.0.0.1 --port 9881   # 约 150 秒加载

# 单测（默认参考 = Verina 8 秒 + 其文本）
curl.exe -s -X POST http://127.0.0.1:9881/tts -H "Content-Type: application/json" `
  --data-binary "@D:\2026\11\window\data\req2.json" -o D:\2026\11\window\data\vo\t3.wav

# 批量（13 段，逐句合成 + 重试）
node D:\2026\11\window\scripts\190-render-sentences.mjs
```

评测量化：`词数 ÷ 时长 × 60 = wpm`，落在 120–180 之外即视为失败。

## 七、诉求

请给出**能稳定产出 120–180 wpm 英文旁白**的方案，优先级从高到低：

1. **修好 Verina v2ProPlus**：需要补哪些基础资产（具体文件名 + 下载地址）、`config.yaml` 该怎么写、推荐采样参数是多少。给出可粘贴的配置与命令。
2. 若 v2ProPlus 在本整合包上不可修，**改用 v2 底模 + Verina 音色参考**的稳定参数组合（`top_k/top_p/temperature/repetition_penalty/sample_steps` 各取什么值、`text_split_method` 用什么）。
3. 若两者都不行，给出**替代路径**（例如换用其它英文 TTS 权重，须给出可直接下载的仓库与文件名，且能在本机 8 GB 显存内跑）。

## 八、约束

- 不要改 `demo/vo.txt` 的台词文本。
- 保留"音色固定 + 语调可换"的能力（`TIMBRE_REF` + 请求里的 `ref_audio`/`prompt_text`）。
- 输出 32 kHz 单声道 wav。
- 机器无外网直连（GitHub 直连失败、HF 需走 `hf-mirror.com`），下载地址要给镜像可达的。
