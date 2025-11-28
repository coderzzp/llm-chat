# ⚡ Giggle Talk - 极速语音对话

基于 **Azure Speech Services** 的全流式语音对话系统，实现极致低延迟的交互体验。

## 🎯 方案特点

### 方案 B：Azure 全流式流水线

- **STT (Speech-to-Text)**: Azure 实时语音识别，边听边转文字
- **LLM**: OpenAI/OpenRouter 流式响应，边生成边输出
- **TTS (Text-to-Speech)**: Azure 语音合成，边收到文字边播放

### 🚀 性能优化

1. **客户端直连 Azure**: 浏览器直接使用 Azure Speech SDK，减少服务器中转延迟
2. **流式处理**: STT → LLM → TTS 全链路流式，无需等待完整响应
3. **句子级触发**: LLM 每生成一个完整句子立即触发 TTS，无需等待全文
4. **Push-to-Talk**: 长按说话，松开发送，移开取消，类似微信语音交互

### 📊 预期延迟

- **首字延迟**: ~500-1000ms (用户说完 → 听到 AI 第一个字)
- **整体响应**: 比传统串行方案快 **1-3 秒**

## 🛠️ 技术栈

- **Frontend**: Next.js 14 + React + TypeScript
- **Speech**: Azure Cognitive Services Speech SDK
- **LLM**: OpenAI API (支持 OpenRouter 代理)
- **Styling**: Tailwind CSS

## 📦 安装

```bash
npm install
```

## ⚙️ 配置

创建 `.env.local` 文件：

```bash
# OpenAI (或 OpenRouter)
OPENAI_API_KEY=your_openai_key
OPENAI_API_BASE=https://openrouter.ai/api/v1  # 可选，使用 OpenRouter
OPENAI_MODEL=openai/gpt-4o-mini  # 可选，默认 gpt-4o-mini

# Azure Speech Services (必需)
AZURE_SPEECH_KEY=your_azure_speech_key
AZURE_SPEECH_REGION=eastus  # 例如: eastus, japanwest

# Realtime（任选其一即可）
# 1) 直连 OpenAI Realtime
OPENAI_REALTIME_KEY=sk-xxxx
OPENAI_REALTIME_MODEL=gpt-4o-realtime-preview

# 2) 使用 Azure OpenAI Realtime（推荐在国内环境）
AZURE_OPENAI_REALTIME_ENDPOINT=https://your-resource.openai.azure.com
AZURE_OPENAI_REALTIME_KEY=your_azure_openai_key
AZURE_OPENAI_REALTIME_DEPLOYMENT=gpt-4o-realtime  # 部署名称
AZURE_OPENAI_REALTIME_API_VERSION=2024-10-21-preview  # 可选
```

### 获取 Azure Speech 密钥

1. 访问 [Azure Portal](https://portal.azure.com)
2. 创建 "Cognitive Services" 资源
3. 选择 "Speech Services"
4. 获取 Key 和 Region

## 🚀 运行

```bash
npm run dev
```

访问 `http://localhost:3000`

- `/`：Azure Speech + OpenAI 流水线
- `/realtime`：WebRTC Realtime 语音（自动选用 Azure/OpenAI，取决于环境变量）

## 💡 使用方法

1. **长按**大按钮开始说话
2. **松开**按钮发送语音并获得回复
3. **移开**按钮取消当前输入

## 🎨 交互设计

- **蓝色脉冲**: 正在听
- **灰色旋转**: 思考中/播放中
- **红色方块**: 停止录音图标
- **实时字幕**: 显示识别的文字

## 📝 架构说明

### 流式处理流程

```
用户说话
  ↓
Azure STT (实时识别)
  ↓
显示实时字幕
  ↓
用户松开 → 发送完整文本
  ↓
OpenAI LLM (流式生成)
  ↓
每个句子 → 立即触发 Azure TTS
  ↓
边播放边继续生成
```

### 关键优化点

1. **无 VAD 等待**: 用户控制录音结束，无需等待语音活动检测
2. **句子级切分**: 使用正则表达式提取完整句子，立即播放
3. **并行处理**: LLM 生成和 TTS 播放并行进行
4. **队列管理**: TTS 使用 Promise 链确保顺序播放

## 🔧 自定义

### 修改语音

编辑 `app/page.tsx`:

```typescript
speechConfig.speechSynthesisVoiceName = 'zh-CN-XiaoxiaoNeural'; // 更换音色
```

可选音色：
- `zh-CN-XiaoxiaoNeural`: 女声，自然
- `zh-CN-YunxiNeural`: 男声，沉稳
- `zh-CN-YunyangNeural`: 男声，新闻播报

### 修改语速

编辑 `app/page.tsx`:

```typescript
<prosody rate='1.1'>  // 1.0 = 正常，1.2 = 快 20%
```

## 📄 License

MIT

## 🙏 致谢

- Azure Cognitive Services
- OpenAI
- Next.js
