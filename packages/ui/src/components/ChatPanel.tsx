import { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  agentId?: string;
}

interface ChatPanelProps {
  messages: ChatMessage[];
  onSubmit: (message: string) => void;
  isProcessing?: boolean;
  placeholder?: string;
}

export function ChatPanel({
  messages,
  onSubmit,
  isProcessing = false,
  placeholder = 'Ask Fermata anything...',
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isProcessing) return;
    onSubmit(trimmed);
    setInput('');
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e as unknown as React.FormEvent);
    }
  }

  return (
    <div className="flex flex-col h-full">
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0">
        <AnimatePresence initial={false}>
          {messages.map((msg) => (
            <MessageBubble key={msg.id} message={msg} />
          ))}
        </AnimatePresence>
        {isProcessing && <TypingIndicator />}
      </div>

      <form
        onSubmit={handleSubmit}
        className="border-t border-zinc-800 p-3 flex gap-2 items-end"
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={1}
          disabled={isProcessing}
          className="
            flex-1 resize-none rounded-lg border border-zinc-700 bg-zinc-900
            px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600
            focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/30
            disabled:opacity-50 transition-colors
          "
          style={{ maxHeight: '8rem', overflowY: 'auto' }}
        />
        <button
          type="submit"
          disabled={!input.trim() || isProcessing}
          className="
            rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-30
            px-3 py-2 text-sm font-medium text-white transition-colors
            disabled:cursor-not-allowed
          "
        >
          ↑
        </button>
      </form>
    </div>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === 'user';
  const isSystem = message.role === 'system';

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
    >
      <div
        className={`
          max-w-[85%] rounded-xl px-3 py-2 text-sm
          ${isUser
            ? 'bg-indigo-600 text-white rounded-br-sm'
            : isSystem
              ? 'bg-zinc-800/50 text-zinc-500 text-xs italic'
              : 'bg-zinc-800 text-zinc-100 rounded-bl-sm'
          }
        `}
      >
        {message.agentId && !isUser && (
          <p className="text-[10px] text-zinc-500 mb-1">{message.agentId}</p>
        )}
        <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
      </div>
    </motion.div>
  );
}

function TypingIndicator() {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="flex items-center gap-1 px-3"
    >
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="h-1.5 w-1.5 rounded-full bg-indigo-400"
          animate={{ opacity: [0.3, 1, 0.3] }}
          transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.2 }}
        />
      ))}
    </motion.div>
  );
}
