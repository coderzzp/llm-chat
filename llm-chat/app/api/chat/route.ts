import OpenAI from 'openai';

// 创建 OpenAI 客户端，使用 OpenRouter 作为代理
const openai = new OpenAI({
  apiKey: process.env.OPEN_ROUTER_API_KEY,
  baseURL: process.env.OPENAI_API_BASE || 'https://openrouter.ai/api/v1',
  defaultHeaders: {
    'HTTP-Referer': 'http://localhost:3000', // 可选，用于 OpenRouter 统计
    'X-Title': 'LLM Chat', // 可选，显示在 OpenRouter 面板
  },
});

// 设置运行时为 edge 以获得更快的响应
export const runtime = 'edge';

export async function POST(req: Request) {
  try {
    const { messages } = await req.json();

    // 获取模型名称，默认使用 openai/gpt-4o-mini
    const model = process.env.OPENAI_MODEL || 'openai/gpt-4o-mini';

    // 调用 OpenAI API（通过 OpenRouter 代理）
    const stream = await openai.chat.completions.create({
      model: model,
      stream: true,
      messages: messages,
      temperature: 0.7,
      max_tokens: 2000,
    });

    // 创建 SSE 响应流
    const encoder = new TextEncoder();
    const readable = new ReadableStream({
      async start(controller) {
        try {
          for await (const chunk of stream) {
            const content = chunk.choices[0]?.delta?.content || '';
            if (content) {
              // SSE 格式：data: {content}\n\n
              const data = `data: ${JSON.stringify({ content })}\n\n`;
              controller.enqueue(encoder.encode(data));
            }
          }
          // 发送结束信号
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        } catch (error) {
          console.error('Stream error:', error);
          controller.error(error);
        }
      },
    });

    return new Response(readable, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });
  } catch (error) {
    console.error('Chat API Error:', error);
    return new Response(
      JSON.stringify({ error: 'Failed to process chat request' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

