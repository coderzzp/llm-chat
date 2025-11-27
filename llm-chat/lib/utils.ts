// Split text into sentences for streaming TTS
// Aggressive splitting to minimize latency
export function splitIntoSentences(text: string): string[] {
  // Match text followed by punctuation (Chinese and English)
  const sentences = text.match(/[^。！？.!?，,、；;：:]+[。！？.!?，,、；;：:]+/g) || [];
  return sentences.map(s => s.trim()).filter(s => s.length > 1);
}

// Extract complete sentences from a buffer
// Returns [completeSentences, remainingBuffer]
export function extractCompleteSentences(buffer: string): [string[], string] {
  // Find the last punctuation mark
  const lastPunctIdx = Math.max(
    buffer.lastIndexOf('。'),
    buffer.lastIndexOf('！'), 
    buffer.lastIndexOf('？'),
    buffer.lastIndexOf('.'),
    buffer.lastIndexOf('!'),
    buffer.lastIndexOf('?'),
    buffer.lastIndexOf('，'),
    buffer.lastIndexOf(',')
  );

  if (lastPunctIdx === -1) {
    return [[], buffer];
  }

  const complete = buffer.slice(0, lastPunctIdx + 1);
  const remaining = buffer.slice(lastPunctIdx + 1);
  
  // Split complete part into sentences
  const sentences = splitIntoSentences(complete);
  
  return [sentences, remaining];
}

