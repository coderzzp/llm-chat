import { NextResponse } from 'next/server';
import { ProxyAgent } from 'undici';

// 改用 Node.js runtime 以支持 https_proxy 环境变量
export const runtime = 'nodejs';

// 使用 GA 版本的 client_secrets 端点
const OPENAI_ENDPOINT = 'https://api.openai.com/v1/realtime/client_secrets';

// 读取代理配置
const PROXY_URL = process.env.https_proxy || process.env.HTTPS_PROXY || process.env.http_proxy || process.env.HTTP_PROXY;

const AZURE_ENDPOINT = process.env.AZURE_OPENAI_REALTIME_ENDPOINT;
const AZURE_KEY = process.env.AZURE_OPENAI_REALTIME_KEY;
const AZURE_DEPLOYMENT = process.env.AZURE_OPENAI_REALTIME_DEPLOYMENT;
const AZURE_API_VERSION = process.env.AZURE_OPENAI_REALTIME_API_VERSION || '2024-10-21-preview';

// GA 版本的 client_secrets 端点不需要这些参数
// 这些配置在 WebSocket 连接后通过 session.update 发送

function sanitizeEndpoint(endpoint: string) {
  return endpoint.endsWith('/') ? endpoint.slice(0, -1) : endpoint;
}

async function createAzureSession() {
  if (!AZURE_ENDPOINT || !AZURE_KEY || !AZURE_DEPLOYMENT) {
    throw new Error('Missing Azure Realtime configuration');
  }

  const base = sanitizeEndpoint(AZURE_ENDPOINT);
  const url = `${base}/openai/realtime/sessions?api-version=${AZURE_API_VERSION}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'api-key': AZURE_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: AZURE_DEPLOYMENT,
      deployment: AZURE_DEPLOYMENT,
      voice: 'alloy',
      input_audio_format: 'pcm16',
      output_audio_format: 'pcm16',
    }),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Azure realtime error (${response.status}): ${message}`);
  }

  const session = await response.json();
  return {
    ...session,
    base_url: session.base_url ?? `${base}/openai/realtime`,
  };
}

async function createOpenAISession() {
  const apiKey = process.env.OPENAI_REALTIME_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('Missing OPENAI_REALTIME_KEY (or fallback OPENAI_API_KEY)');
  }

  const model = process.env.OPENAI_REALTIME_MODEL || 'gpt-4o-realtime-preview';

  // 如果设置了代理，使用 undici ProxyAgent
  // GA 版本的 client_secrets 端点需要 session.type 参数
  const fetchOptions: RequestInit & { dispatcher?: any } = {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      session: {
        type: 'realtime',
      },
    }),
  };

  if (PROXY_URL) {
    fetchOptions.dispatcher = new ProxyAgent(PROXY_URL);
  }

  const response = await fetch(OPENAI_ENDPOINT, fetchOptions);

  if (!response.ok) {
    const message = await response.text();
    throw new Error(`OpenAI realtime error (${response.status}): ${message}`);
  }

  const data = await response.json();
  
  console.log('[DEBUG] OpenAI client_secrets response:', JSON.stringify(data, null, 2));
  
  // GA 版本的 client_secrets 端点直接返回 client_secret 字符串或对象
  // 需要包装成我们期望的格式
  return {
    client_secret: data,  // 整个响应就是 client_secret
    model: model,
    base_url: 'https://api.openai.com/v1/realtime',
  };
}

export async function GET() {
  try {
    const useAzure = AZURE_ENDPOINT && AZURE_KEY && AZURE_DEPLOYMENT;
    const session = useAzure ? await createAzureSession() : await createOpenAISession();

    const clientSecret =
      session?.client_secret?.value || session?.client_secret || session?.client_secret?.secret;

    if (!clientSecret) {
      throw new Error('Realtime session missing client_secret');
    }

    // 返回完整的 session 对象，确保 SDK 能正确解析
    console.log('[DEBUG] Returning session:', JSON.stringify(session, null, 2));
    return NextResponse.json(session);
  } catch (error) {
    console.error('Realtime token route error', error);
    const message = error instanceof Error ? error.message : 'Internal realtime error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}



