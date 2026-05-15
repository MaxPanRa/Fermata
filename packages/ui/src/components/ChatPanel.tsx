import { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  agentId?: string;
  agentName?: string;
  header?: string;
  taskId?: string;
  taskLinkLabel?: string;
  variant?: 'notice' | 'status' | 'error';
}

interface ChatPanelProps {
  messages: ChatMessage[];
  onSubmit: (message: string) => void;
  isProcessing?: boolean;
  canSubmit?: boolean;
  placeholder?: string;
  onOpenTask?: (taskId: string) => void;
}

export function ChatPanel({
  messages,
  onSubmit,
  isProcessing = false,
  canSubmit = !isProcessing,
  placeholder = 'Ask Fermata anything...',
  onOpenTask,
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
    if (!trimmed || !canSubmit) return;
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
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 py-2">
        <AnimatePresence initial={false}>
          {messages.map((msg) => (
            <MessageBubble
              key={msg.id}
              message={msg}
              {...(onOpenTask !== undefined && { onOpenTask })}
            />
          ))}
        </AnimatePresence>
        {isProcessing && <TypingIndicator />}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-end gap-1.5 border-t border-zinc-800 p-2"
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={1}
          disabled={!canSubmit}
          className="
            flex-1 resize-none rounded-md border border-zinc-800 bg-zinc-900/80
            px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600
            focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/30
            disabled:opacity-50 transition-colors
          "
          style={{ maxHeight: '6rem', overflowY: 'auto' }}
        />
        <button
          type="submit"
          disabled={!input.trim() || !canSubmit}
          className="
            rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-30
            px-2.5 py-1.5 text-xs font-medium text-white transition-colors
            disabled:cursor-not-allowed
          "
        >
          ↑
        </button>
      </form>
    </div>
  );
}

function MessageBubble({
  message,
  onOpenTask,
}: {
  message: ChatMessage;
  onOpenTask?: (taskId: string) => void;
}) {
  const isUser = message.role === 'user';
  const isSystem = message.role === 'system';
  const isStatus = message.variant === 'status';
  const isError = message.variant === 'error';
  const title = message.header ?? message.agentName ?? message.agentId;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
    >
      <div
        className={`
          max-w-[88%] rounded-md px-2.5 py-1.5 text-xs
          ${
            isUser
              ? 'bg-indigo-600 text-white'
              : isError
                ? 'border border-amber-500/40 bg-amber-950/30 text-amber-300'
                : isStatus
                  ? 'bg-zinc-800/90 text-zinc-100'
                  : isSystem
                    ? 'bg-zinc-900/70 text-zinc-500 italic'
                    : 'bg-zinc-800/90 text-zinc-100'
          }
        `}
      >
        {!isUser && (title || message.taskId) && (
          <div className="mb-1 flex min-w-0 items-center gap-1 text-[10px] text-zinc-500">
            {title && <span className="min-w-0 truncate">{title}</span>}
            {message.taskId && onOpenTask && (
              <>
                <span className="shrink-0">-</span>
                <button
                  type="button"
                  onClick={() => onOpenTask(message.taskId!)}
                  className="shrink-0 text-indigo-400 underline-offset-2 hover:underline"
                >
                  {message.taskLinkLabel ?? '(Task)'}
                </button>
              </>
            )}
          </div>
        )}
        {message.content && <p className="whitespace-pre-wrap leading-snug">{message.content}</p>}
      </div>
    </motion.div>
  );
}

function TypingIndicator() {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="flex items-center gap-1 px-2"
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
