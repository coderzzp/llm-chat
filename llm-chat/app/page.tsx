'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import * as sdk from 'microsoft-cognitiveservices-speech-sdk';
import { extractCompleteSentences } from '@/lib/utils';

type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
};

export default function Home() {
  // State
  const [status, setStatus] = useState<'idle' | 'listening' | 'processing' | 'thinking' | 'speaking'>('idle');
  const [transcript, setTranscript] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [tokenData, setTokenData] = useState<{ token: string; region: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Refs for SDK objects
  const recognizerRef = useRef<sdk.SpeechRecognizer | null>(null);
  const synthesizerRef = useRef<sdk.SpeechSynthesizer | null>(null);
  const playerRef = useRef<sdk.SpeakerAudioDestination | null>(null);
  const transcriptRef = useRef('');
  const lastRecognizedTimeRef = useRef<number>(0);
  
  // Audio Context for resuming (browser policy)
  const audioContextRef = useRef<AudioContext | null>(null);

  // Queue for TTS to ensure sequential playback
  const ttsQueueRef = useRef<Promise<void>>(Promise.resolve());
  const isSpeakingRef = useRef(false);

  // Fetch Token on Mount
  useEffect(() => {
    async function fetchToken() {
      try {
        const res = await fetch('/api/speech-token');
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        setTokenData(data);
      } catch (e) {
        console.error(e);
        setError('Failed to initialize Azure Speech service');
      }
    }
    fetchToken();

    // Initialize AudioContext
    if (typeof window !== 'undefined') {
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
    }

    return () => {
      // Cleanup
      if (recognizerRef.current) {
        recognizerRef.current.close();
      }
      if (synthesizerRef.current) {
        synthesizerRef.current.close();
      }
    };
  }, []);

  // Keep transcript ref in sync
  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  // Initialize Synthesizer (reused for streaming TTS)
  const getSynthesizer = useCallback(() => {
    if (!tokenData) return null;
    if (synthesizerRef.current) return synthesizerRef.current;

    const speechConfig = sdk.SpeechConfig.fromAuthorizationToken(tokenData.token, tokenData.region);
    speechConfig.speechSynthesisVoiceName = 'zh-CN-XiaoxiaoNeural';
    speechConfig.speechSynthesisOutputFormat = sdk.SpeechSynthesisOutputFormat.Audio24Khz48KBitRateMonoMp3;
    
    const player = new sdk.SpeakerAudioDestination();
    playerRef.current = player;
    
    const audioConfig = sdk.AudioConfig.fromSpeakerOutput(player);
    const synthesizer = new sdk.SpeechSynthesizer(speechConfig, audioConfig);
    synthesizerRef.current = synthesizer;
    
    return synthesizer;
  }, [tokenData]);

  // Speak text with queuing for sequential playback
  const speakText = useCallback((text: string) => {
    const synthesizer = getSynthesizer();
    if (!synthesizer || !text.trim()) return;

    // Chain promises to play sequentially
    ttsQueueRef.current = ttsQueueRef.current.then(() => {
      return new Promise<void>((resolve) => {
        isSpeakingRef.current = true;
        
        // Use SSML for better control
        const ssml = `
          <speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'>
            <voice name='zh-CN-XiaoxiaoNeural'>
              <prosody rate='1.1'>
                ${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}
              </prosody>
            </voice>
          </speak>
        `;

        synthesizer.speakSsmlAsync(
          ssml,
          (result) => {
            if (result.reason === sdk.ResultReason.SynthesizingAudioCompleted) {
              resolve();
            } else {
              console.error('TTS Synthesis failed', result.errorDetails);
              resolve();
            }
          },
          (err) => {
            console.error('TTS Error', err);
            resolve();
          }
        );
      });
    }).finally(() => {
      isSpeakingRef.current = false;
    });
  }, [getSynthesizer]);

  // Stop all TTS playback
  const stopTTS = useCallback(() => {
    if (synthesizerRef.current) {
      try {
        synthesizerRef.current.close();
        synthesizerRef.current = null;
      } catch (e) {
        console.error('Error stopping TTS:', e);
      }
    }
    // Reset queue
    ttsQueueRef.current = Promise.resolve();
    isSpeakingRef.current = false;
  }, []);

  // Handle Chat with full streaming pipeline
  const handleChat = async (userText: string) => {
    if (!userText.trim()) return;

    // Add user message
    setMessages(prev => [...prev, { role: 'user', content: userText }]);
    setStatus('thinking');
    
    // Prepare request
    const history = [...messages, { role: 'user', content: userText }];

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history }),
      });

      if (!response.ok) throw new Error('Network response was not ok');
      if (!response.body) throw new Error('No response body');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      
      let buffer = '';
      let fullResponse = '';
      let assistantMessageAdded = false;

      setStatus('speaking');

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n');
        
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.slice(6);
            if (data === '[DONE]') break;
            
            try {
              const json = JSON.parse(data);
              const content = json.content || '';
              
              if (content) {
                buffer += content;
                fullResponse += content;

                // Update UI incrementally
                if (!assistantMessageAdded) {
                  setMessages(prev => [...prev, { role: 'assistant', content: fullResponse }]);
                  assistantMessageAdded = true;
                } else {
                  setMessages(prev => {
                    const newMsgs = [...prev];
                    newMsgs[newMsgs.length - 1].content = fullResponse;
                    return newMsgs;
                  });
                }

                // Extract complete sentences and speak immediately
                const [sentences, remaining] = extractCompleteSentences(buffer);
                
                if (sentences.length > 0) {
                  // Speak each sentence immediately
                  sentences.forEach(sentence => {
                    speakText(sentence);
                  });
                  buffer = remaining;
                }
              }
            } catch (e) {
              // Ignore parse errors for partial lines
            }
          }
        }
      }

      // Flush remaining buffer
      if (buffer.trim()) {
        speakText(buffer);
      }
      
      // Wait for TTS queue to finish before going idle
      await ttsQueueRef.current;
      setStatus('idle');

    } catch (err) {
      console.error('Chat error:', err);
      setStatus('idle');
      setError('对话出错，请重试');
      setTimeout(() => setError(null), 3000);
    }
  };

  // Start Listening (STT)
  const startListening = useCallback(async () => {
    if (!tokenData) return;

    // Resume AudioContext if needed (browser policy)
    if (audioContextRef.current?.state === 'suspended') {
      await audioContextRef.current.resume();
    }

    // Stop any current TTS
    stopTTS();

    const speechConfig = sdk.SpeechConfig.fromAuthorizationToken(tokenData.token, tokenData.region);
    speechConfig.speechRecognitionLanguage = 'zh-CN';

    const audioConfig = sdk.AudioConfig.fromDefaultMicrophoneInput();
    const recognizer = new sdk.SpeechRecognizer(speechConfig, audioConfig);

    // Real-time transcript updates
    recognizer.recognizing = (s, e) => {
      setTranscript(e.result.text);
      transcriptRef.current = e.result.text;
    };

    recognizer.recognized = (s, e) => {
      if (e.result.reason === sdk.ResultReason.RecognizedSpeech) {
        const text = e.result.text;
        setTranscript(text);
        transcriptRef.current = text;
        lastRecognizedTimeRef.current = Date.now();
        console.log('Recognized:', text, 'at', new Date().toISOString());
      }
    };

    recognizer.startContinuousRecognitionAsync();
    recognizerRef.current = recognizer;
    setStatus('listening');
    setTranscript('');
  }, [tokenData, stopTTS]);

  // Stop Listening
  const stopListening = useCallback((cancelled = false): Promise<string> => {
    return new Promise((resolve) => {
      if (!recognizerRef.current) {
        resolve('');
        return;
      }

      if (cancelled) {
        // 取消：立即关闭
        recognizerRef.current.stopContinuousRecognitionAsync(() => {
          recognizerRef.current?.close();
          recognizerRef.current = null;
        });
        setStatus('idle');
        setTranscript('');
        resolve('');
      } else {
        // 正常结束：等待最终识别结果
        const startTranscript = transcriptRef.current;
        const startTime = Date.now();
        
        console.log('Stopping recognition, current transcript:', startTranscript);
        
        // 停止识别
        recognizerRef.current.stopContinuousRecognitionAsync(() => {
          console.log('Stop command sent');
          
          // 等待最后的识别事件（最多 800ms）
          const checkInterval = setInterval(() => {
            const elapsed = Date.now() - startTime;
            const timeSinceLastRecognized = Date.now() - lastRecognizedTimeRef.current;
            
            // 条件 1: 超过 800ms
            // 条件 2: 最后一次识别后已经过了 300ms（说明识别已完成）
            if (elapsed > 800 || (lastRecognizedTimeRef.current > startTime && timeSinceLastRecognized > 300)) {
              clearInterval(checkInterval);
              
              const finalText = transcriptRef.current;
              console.log('Final transcript:', finalText, 'elapsed:', elapsed + 'ms');
              
              recognizerRef.current?.close();
              recognizerRef.current = null;
              resolve(finalText);
            }
          }, 50);
        });
      }
    });
  }, []);

  // Button Handlers for Push-to-Talk
  const handlePointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    if (status === 'idle') {
      startListening();
    }
  };

  const handlePointerUp = async (e: React.PointerEvent) => {
    e.preventDefault();
    
    if (status !== 'listening') return;

    // 显示处理中状态
    setStatus('processing');
    
    // 等待停止识别并获取最终文本
    const text = await stopListening(false);
    
    if (text && text.trim().length > 0) {
      handleChat(text);
    } else {
      setStatus('idle');
    }
  };

  const handlePointerLeave = async (e: React.PointerEvent) => {
    e.preventDefault();
    if (status === 'listening') {
      await stopListening(true); // Cancel
    }
  };

  return (
    <div className="flex flex-col h-screen bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 text-white overflow-hidden touch-none select-none">
      {/* Header */}
      <div className="p-4 flex justify-between items-center border-b border-gray-700/50 backdrop-blur-sm bg-gray-900/50">
        <div>
          <h1 className="font-bold text-xl">⚡ Giggle Talk</h1>
          <p className="text-xs text-gray-400">Azure 全流式语音对话</p>
        </div>
        <div className="text-xs text-gray-500 text-right">
          <div>STT → LLM → TTS</div>
          <div className="text-green-400">极速流水线</div>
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
              <p>✨ 实时语音识别</p>
              <p>⚡ 流式 LLM 响应</p>
              <p>🔊 边生成边播放</p>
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

        {/* Thinking Indicator */}
        {status === 'thinking' && (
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
            ${(!tokenData) ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
          `}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          disabled={!tokenData || status === 'processing' || status === 'thinking' || status === 'speaking'}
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
