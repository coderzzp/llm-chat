'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Status = 'idle' | 'listening' | 'processing' | 'thinking' | 'speaking';

type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
};

export default function RealtimePage() {
  // State
  const [status, setStatus] = useState<Status>('idle');
  const [transcript, setTranscript] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Refs
  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioWorkletNodeRef = useRef<AudioWorkletNode | null>(null);
  const transcriptRef = useRef('');
  const isConnectedRef = useRef(false);
  const wsReadyPromiseRef = useRef<Promise<void> | null>(null);
  const autoConnectStartedRef = useRef(false);
  const audioQueueRef = useRef<AudioBuffer[]>([]);
  const isPlayingRef = useRef(false);
  const currentUserItemIdRef = useRef<string | null>(null);
  const currentAssistantItemIdRef = useRef<string | null>(null);

  // Initialize AudioContext
  useEffect(() => {
    if (typeof window !== 'undefined' && !audioContextRef.current) {
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    }
    
    return () => {
      cleanup();
    };
  }, []);

  // Keep transcript ref in sync
  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  const stopMicrophone = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(track => track.stop());
      mediaStreamRef.current = null;
    }
    if (audioWorkletNodeRef.current) {
      audioWorkletNodeRef.current.disconnect();
      audioWorkletNodeRef.current = null;
    }
  }, []);

  // Cleanup function
  const cleanup = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    stopMicrophone();
    isConnectedRef.current = false;
    wsReadyPromiseRef.current = null;
  }, [stopMicrophone]);

  // Play audio from AI (queue to ensure sequential playback)
  const playAudio = useCallback((audioData: Int16Array) => {
    const audioContext = audioContextRef.current;
    if (!audioContext) return;

    const float32Data = new Float32Array(audioData.length);
    for (let i = 0; i < audioData.length; i++) {
      float32Data[i] = audioData[i] / 32768.0;
    }

    const audioBuffer = audioContext.createBuffer(1, float32Data.length, 24000);
    audioBuffer.getChannelData(0).set(float32Data);
    audioQueueRef.current.push(audioBuffer);

    const playNext = () => {
      const nextBuffer = audioQueueRef.current.shift();
      if (!nextBuffer) {
        isPlayingRef.current = false;
        setStatus(prev => (prev === 'speaking' ? 'idle' : prev));
        return;
      }

      const source = audioContext.createBufferSource();
      source.buffer = nextBuffer;
      source.connect(audioContext.destination);
      source.onended = () => {
        playNext();
      };
      source.start();
    };

    if (!isPlayingRef.current) {
      isPlayingRef.current = true;
      playNext();
    }
  }, []);

  // Connect to WebSocket
  const connectWebSocket = useCallback(async () => {
    if (isConnectedRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
      return;
    }

    if (wsReadyPromiseRef.current) {
      return wsReadyPromiseRef.current;
    }

    const readyPromise = (async () => {
      try {
        // Fetch session token
        const response = await fetch('/api/realtime-token');
        const data = await response.json();
        
        if (!response.ok) {
          throw new Error(data?.error || '无法获取实时密钥');
        }

        const clientSecret = data.client_secret?.value;
        if (!clientSecret) {
          throw new Error('后端未返回 client_secret');
        }

        // Connect via WebSocket
        const wsUrl = `wss://api.openai.com/v1/realtime?model=gpt-4o-realtime-preview`;
        const ws = new WebSocket(wsUrl, ['realtime', `openai-insecure-api-key.${clientSecret}`]);
        wsRef.current = ws;

        await new Promise<void>((resolve, reject) => {
          const handleOpen = () => {
            console.log('[Realtime] WebSocket connected');
            isConnectedRef.current = true;
            ws.removeEventListener('open', handleOpen);
            ws.removeEventListener('error', handleError);

            ws.send(JSON.stringify({
              type: 'session.update',
              session: {
                type: 'realtime',
                audio: {
                  input: {
                    transcription: {
                      model: 'whisper-1',
                    },
                  },
                },
                instructions: 'You are a helpful bilingual assistant',
              },
              
            }));

            resolve();
          };

          const handleError = (event: Event) => {
            ws.removeEventListener('open', handleOpen);
            ws.removeEventListener('error', handleError);
            reject(new Error(`WebSocket 连接失败: ${event.type}`));
          };

          ws.addEventListener('open', handleOpen);
          ws.addEventListener('error', handleError);
        });

        ws.onmessage = (event) => {
          try {
            const message = JSON.parse(event.data);
            
            if (message.type === 'session.updated') {
              console.log('[Realtime] Session configured');
            } else if (message.type === 'input_audio_buffer.committed') {
              // Audio buffer committed - create placeholder for user message
              const itemId = message.item_id;
              if (itemId) {
                currentUserItemIdRef.current = itemId;
                setMessages(prev => [...prev, { role: 'user', content: '', itemId } as any]);
              }
            } else if (message.type === 'conversation.item.input_audio_transcription.delta') {
              // Real-time user speech transcription (streaming)
              const itemId = message.item_id;
              const delta = message.delta || '';
              
              if (delta) {
                setTranscript(prev => prev + delta);
                
                // Update user message (should already exist from committed event)
                setMessages(prev => {
                  const existingIndex = prev.findIndex(
                    msg => msg.role === 'user' && (msg as any).itemId === itemId
                  );
                  
                  if (existingIndex >= 0) {
                    // Update existing message
                    const updated = [...prev];
                    updated[existingIndex] = {
                      ...updated[existingIndex],
                      content: updated[existingIndex].content + delta,
                    };
                    return updated;
                  }
                  // If not found, it means committed event hasn't arrived yet, skip
                  return prev;
                });
              }
            } else if (message.type === 'conversation.item.input_audio_transcription.completed') {
              // User speech transcription completed
              const itemId = message.item_id;
              const text = message.transcript || '';
              
              setTranscript('');
              
              // Update final user message (should already exist from committed event)
              setMessages(prev => {
                const existingIndex = prev.findIndex(
                  msg => msg.role === 'user' && (msg as any).itemId === itemId
                );
                
                if (existingIndex >= 0) {
                  const updated = [...prev];
                  updated[existingIndex] = {
                    role: 'user',
                    content: text,
                    itemId,
                  } as any;
                  return updated;
                }
                // Fallback: if not found, add it (shouldn't happen normally)
                return [...prev, { role: 'user', content: text, itemId } as any];
              });
            } else if (
              message.type === 'response.audio.delta' ||
              message.type === 'response.output_audio.delta'
            ) {
              // AI audio response
              if (message.delta) {
                setStatus('speaking');
                const audioData = Uint8Array.from(atob(message.delta), c => c.charCodeAt(0));
                const int16Data = new Int16Array(audioData.buffer);
                playAudio(int16Data);
              }
            } else if (message.type === 'response.created') {
              // New response started - track the response
              console.log('[Realtime] Response created');
            } else if (message.type === 'response.output_item.added') {
              // New output item (assistant message) started
              const itemId = message.item?.id;
              if (itemId && message.item?.role === 'assistant') {
                currentAssistantItemIdRef.current = itemId;
              }
            } else if (
              message.type === 'response.audio_transcript.delta' ||
              message.type === 'response.output_audio_transcript.delta' ||
              message.type === 'response.output_text.delta'
            ) {
              // AI text transcript (update assistant message by item_id)
              const itemId = message.item_id || currentAssistantItemIdRef.current;
              const delta = message.delta || '';
              
              if (delta && itemId) {
                setMessages(prev => {
                  const existingIndex = prev.findIndex(
                    msg => msg.role === 'assistant' && (msg as any).itemId === itemId
                  );
                  
                  if (existingIndex >= 0) {
                    // Update existing assistant message
                    const updated = [...prev];
                    updated[existingIndex] = {
                      ...updated[existingIndex],
                      content: updated[existingIndex].content + delta,
                    };
                    return updated;
                  } else {
                    // Create new assistant message
                    return [...prev, { role: 'assistant', content: delta, itemId } as any];
                  }
                });
              }
            } else if (message.type === 'response.completed') {
              currentAssistantItemIdRef.current = null;
              setStatus('idle');
            } else if (message.type === 'response.done') {
              currentAssistantItemIdRef.current = null;
              setStatus('idle');
            } else if (message.type === 'input_audio_buffer.speech_started') {
              console.log('[Realtime] Speech detected');
              setStatus('listening');
            } else if (message.type === 'input_audio_buffer.speech_stopped') {
              console.log('[Realtime] Speech ended');
              setStatus('thinking');
            } else if (message.type === 'error') {
              console.error('[Realtime] Server error:', message.error);
              setError(message.error.message);
            }
          } catch (err) {
            console.error('[Realtime] Message parse error:', err);
          }
        };

        ws.onerror = (err) => {
          console.error('[Realtime] WebSocket error:', err);
          setError('WebSocket 连接错误');
          cleanup();
        };

        ws.onclose = () => {
          console.log('[Realtime] WebSocket closed');
          cleanup();
        };
      } catch (err) {
        console.error('[Realtime] Failed to connect', err);
        setError(err instanceof Error ? err.message : '无法连接实时语音');
        cleanup();
        throw err;
      }
    })();

    wsReadyPromiseRef.current = readyPromise;

    try {
      await readyPromise;
    } finally {
      wsReadyPromiseRef.current = null;
    }
  }, [cleanup, playAudio]);

  useEffect(() => {
    if (autoConnectStartedRef.current) return;
    autoConnectStartedRef.current = true;
    void connectWebSocket();
  }, [connectWebSocket]);

  // Start microphone and connect
  const startListening = useCallback(async () => {
    if (status !== 'idle') return;

    try {
      // Resume AudioContext if needed
      if (audioContextRef.current?.state === 'suspended') {
        await audioContextRef.current.resume();
      }

      // Connect WebSocket first
      await connectWebSocket();

      // Get microphone access
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          channelCount: 1,
          sampleRate: 24000,
          echoCancellation: true,
          noiseSuppression: true,
        } 
      });
      mediaStreamRef.current = stream;

      // Set up audio processing
      const audioContext = audioContextRef.current!;
      const source = audioContext.createMediaStreamSource(stream);
      
      // Create ScriptProcessorNode for audio capture (fallback for older browsers)
      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      let chunkCount = 0;
      processor.onaudioprocess = (e) => {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;

        const inputData = e.inputBuffer.getChannelData(0);
        
        // Convert Float32 to Int16 PCM
        const int16Data = new Int16Array(inputData.length);
        for (let i = 0; i < inputData.length; i++) {
          const s = Math.max(-1, Math.min(1, inputData[i]));
          int16Data[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }

        // Send to WebSocket as base64
        const uint8Data = new Uint8Array(int16Data.buffer);
        const base64Audio = btoa(String.fromCharCode(...uint8Data));
        
        wsRef.current.send(JSON.stringify({
          type: 'input_audio_buffer.append',
          audio: base64Audio,
        }));

        chunkCount += 1;
        if (chunkCount % 10 === 0) {
          console.log(`[Realtime] Sent audio chunk #${chunkCount}, size=${base64Audio.length} chars`);
        }
      };

      source.connect(processor);
      processor.connect(audioContext.destination);
      audioWorkletNodeRef.current = processor as any;

      setStatus('listening');
      setTranscript('');
      setError(null);
    } catch (err) {
      console.error('[Realtime] Failed to start listening', err);
      setError('无法访问麦克风');
      cleanup();
    }
  }, [status, connectWebSocket, cleanup]);

  // Stop listening
  const stopListening = useCallback(async (cancelled = false) => {
    if (status !== 'listening') return;

    stopMicrophone();

    if (cancelled) {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          type: 'input_audio_buffer.clear',
        }));
      }
      setStatus('idle');
      setTranscript('');
      return;
    }

    // Give a short grace period so the last audio chunks reach the server
    await new Promise(resolve => setTimeout(resolve, 150));

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        type: 'input_audio_buffer.commit',
      }));
      
      wsRef.current.send(JSON.stringify({
        type: 'response.create',
      }));
    }
    
    setStatus('processing');
  }, [status, stopMicrophone]);

  // Button Handlers for Push-to-Talk
  const handlePointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    if (status === 'idle') {
      startListening();
    }
  };

  const handlePointerUp = async (e: React.PointerEvent) => {
    e.preventDefault();
    if (status === 'listening') {
      await stopListening(false);
    }
  };

  const handlePointerLeave = async (e: React.PointerEvent) => {
    e.preventDefault();
    if (status === 'listening') {
      await stopListening(true);
    }
  };

  return (
    <div className="flex flex-col h-screen bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 text-white overflow-hidden touch-none select-none">
      {/* Header */}
      <div className="p-4 flex justify-between items-center border-b border-gray-700/50 backdrop-blur-sm bg-gray-900/50">
        <div>
          <h1 className="font-bold text-xl">⚡ OpenAI Realtime</h1>
          <p className="text-xs text-gray-400">GPT-4o 实时语音对话</p>
        </div>
        <div className="text-xs text-gray-500 text-right">
          <div>WebSocket + WebRTC</div>
          <div className="text-green-400">原生实时</div>
        </div>
      </div>

      {/* Chat Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-gray-500">
            <div className="text-6xl mb-4">🎙️</div>
            <p className="text-lg mb-2">长按下方按钮开始对话</p>
            <p className="text-sm text-gray-600">松开发送 · 移开取消</p>
            <div className="mt-8 text-xs text-gray-700 space-y-1">
              <p>✨ OpenAI Realtime API</p>
              <p>⚡ 服务端 VAD 检测</p>
              <p>🔊 原生语音对话</p>
            </div>
          </div>
        )}
        
        {messages.map((msg, idx) => (
          <div key={idx} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[80%] p-4 rounded-2xl shadow-lg ${
              msg.role === 'user' 
                ? 'bg-gradient-to-br from-blue-600 to-blue-700 text-white rounded-br-sm' 
                : 'bg-gradient-to-br from-gray-700 to-gray-800 text-gray-100 rounded-bl-sm'
            }`}>
              <p className="whitespace-pre-wrap">{msg.content}</p>
            </div>
          </div>
        ))}
        
        {/* Live Transcript */}
        {status === 'listening' && (
          <div className="flex justify-end">
            <div className="max-w-[80%] p-4 rounded-2xl bg-blue-600/30 text-blue-200 rounded-br-sm border border-blue-500/50 animate-pulse">
              {transcript || '正在听...'}
            </div>
          </div>
        )}

        {/* Processing/Thinking Indicator */}
        {(status === 'processing' || status === 'thinking') && (
          <div className="flex justify-start">
            <div className="bg-gray-700/50 rounded-2xl px-5 py-4 rounded-bl-sm border border-gray-600/50">
              <div className="flex gap-1.5">
                <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></div>
                <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></div>
                <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Push-to-Talk Button */}
      <div className="p-8 flex justify-center items-center bg-gray-900/80 backdrop-blur-sm border-t border-gray-700/50 pb-12">
        <button
          className={`
            relative w-32 h-32 rounded-full flex items-center justify-center transition-all duration-200
            ${status === 'listening' 
              ? 'scale-110 bg-gradient-to-br from-red-500 to-red-600 shadow-[0_0_60px_rgba(239,68,68,0.6)]' 
              : status === 'processing' || status === 'thinking' || status === 'speaking'
              ? 'bg-gradient-to-br from-gray-600 to-gray-700 cursor-not-allowed opacity-70'
              : 'bg-gradient-to-br from-blue-600 to-blue-700 shadow-2xl active:scale-95 hover:shadow-[0_0_40px_rgba(59,130,246,0.5)]'
            }
          `}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          disabled={status === 'processing' || status === 'thinking' || status === 'speaking'}
        >
          {status === 'listening' ? (
            <div className="w-10 h-10 bg-white rounded-sm shadow-lg" />
          ) : status === 'processing' || status === 'thinking' || status === 'speaking' ? (
            <svg className="w-12 h-12 text-white animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
          ) : (
            <svg className="w-14 h-14 text-white drop-shadow-lg" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
            </svg>
          )}
          
          {/* Pulse animation when listening */}
          {status === 'listening' && (
            <>
              <div className="absolute w-full h-full rounded-full border-4 border-red-400 animate-ping opacity-40"></div>
              <div className="absolute w-full h-full rounded-full border-2 border-red-300 animate-pulse opacity-60"></div>
            </>
          )}
        </button>
      </div>
      
      {/* Status Text */}
      <div className="absolute bottom-32 left-1/2 transform -translate-x-1/2 text-center">
        <p className="text-sm text-gray-400">
          {status === 'idle' && '长按说话'}
          {status === 'listening' && '正在听...'}
          {status === 'processing' && '处理中...'}
          {status === 'thinking' && '思考中...'}
          {status === 'speaking' && '播放中...'}
        </p>
      </div>

      {/* Error Toast */}
      {error && (
        <div className="absolute top-20 left-1/2 transform -translate-x-1/2 bg-red-500/95 text-white px-6 py-3 rounded-full text-sm shadow-2xl backdrop-blur-sm animate-fade-in">
          {error}
        </div>
      )}
    </div>
  );
}
