# 🚀 快速开始

## 环境变量配置

创建 `.env.local` 文件（项目根目录）：

```bash
# OpenAI (或 OpenRouter)
OPENAI_API_KEY=your_openai_key_here
OPENAI_API_BASE=https://openrouter.ai/api/v1
OPENAI_MODEL=openai/gpt-4o-mini

# Azure Speech Services (必需)
AZURE_SPEECH_KEY=your_azure_speech_key_here
AZURE_SPEECH_REGION=eastus
```

## 获取 Azure Speech 密钥

1. 访问 [Azure Portal](https://portal.azure.com)
2. 创建 "Cognitive Services" → "Speech Services"
3. 获取 **Key** 和 **Region**

## 运行项目

```bash
npm install
npm run dev
```

访问 `http://localhost:3000`

## 使用说明

- **长按**按钮：开始录音
- **松开**按钮：发送并获得回复
- **移开**按钮：取消录音

## 性能预期

- **首字延迟**: ~500-1000ms
- **比传统方案快**: 1-3 秒

## 技术架构

```
用户说话 → Azure STT (实时) → OpenAI LLM (流式) → Azure TTS (边播边生成)
```

全链路流式处理，句子级触发，极致低延迟！

