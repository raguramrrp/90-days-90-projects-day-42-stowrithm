import React, { useEffect, useRef, useState } from 'react';
import { Bot, Send, Sparkles, X } from 'lucide-react';
import { apiFetch } from '../api';
import { useAppStore } from '../store';

interface Msg {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  items?: string[];
  kind?: string;
}

const QUICK_PROMPTS = [
  'Show low stock items',
  'Which SKUs are expiring soon?',
  'Zone D temp and energy draw',
  'Why is Dock 02 blocked?',
  'Enable lights-out mode',
  'Dispatch wave',
  'Generate shift summary',
];

export const CopilotDrawer: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { selectedWarehouseId } = useAppStore();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([
    {
      id: 0,
      role: 'assistant',
      text: 'Operations Copilot online. Ask live warehouse queries or issue guarded WCS commands.',
      kind: 'info',
    },
  ]);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs, open]);

  if (!open) return null;

  const send = async (text: string) => {
    const clean = text.trim();
    if (!clean || busy) return;
    setInput('');
    setMsgs((m) => [...m, { id: Date.now(), role: 'user', text: clean }]);
    setBusy(true);
    try {
      const res = await apiFetch<any>('/copilot/query', {
        method: 'POST',
        body: JSON.stringify({ message: clean, warehouse_id: selectedWarehouseId }),
      });
      setMsgs((m) => [
        ...m,
        {
          id: Date.now() + 1,
          role: 'assistant',
          text: res.reply,
          items: res.items,
          kind: res.kind,
        },
      ]);
    } catch (e: any) {
      setMsgs((m) => [
        ...m,
        { id: Date.now() + 1, role: 'assistant', text: e?.message || 'Query failed.', kind: 'warning' },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-[80] w-[360px] max-w-[calc(100vw-2rem)] h-[470px] max-h-[80vh] rounded-2xl bg-[#090f1c] border border-slate-700 shadow-2xl flex flex-col overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between bg-[#0c1424]">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-amber-500/20 border border-amber-500/40 flex items-center justify-center">
            <Bot className="w-4 h-4 text-amber-400" />
          </div>
          <div>
            <div className="text-xs font-bold text-white">Ops Copilot</div>
            <div className="mono-num text-[9.5px] text-emerald-400">Live DB • Guarded WCS</div>
          </div>
        </div>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-white" aria-label="Close Copilot">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
        {msgs.map((m) => (
          <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[88%] rounded-xl px-3 py-2 leading-relaxed ${
                m.role === 'user'
                  ? 'bg-amber-500 text-slate-950 font-medium'
                  : m.kind === 'warning'
                  ? 'bg-amber-500/12 border border-amber-500/35 text-amber-100'
                  : m.kind === 'action'
                  ? 'bg-emerald-500/12 border border-emerald-500/35 text-emerald-100'
                  : 'bg-[#0d1526] border border-slate-800 text-slate-200'
              }`}
            >
              <div>{m.text}</div>
              {m.items && m.items.length > 0 && (
                <ul className="mt-1.5 space-y-1 mono-num text-[10.5px] text-slate-300 border-t border-slate-700/60 pt-1.5">
                  {m.items.map((it, i) => (
                    <li key={i}>• {it}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <div className="px-3 py-2 border-t border-slate-800/80 flex gap-1.5 overflow-x-auto">
        {QUICK_PROMPTS.map((qp) => (
          <button
            key={qp}
            type="button"
            onClick={() => void send(qp)}
            className="px-2 py-1 rounded-md bg-[#0d1526] border border-slate-700 hover:border-amber-500/50 text-[10px] text-slate-300 whitespace-nowrap shrink-0 flex items-center gap-1"
          >
            <Sparkles className="w-2.5 h-2.5 text-amber-400" /> {qp}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
        className="p-2.5 border-t border-slate-800 flex items-center gap-2 bg-[#0c1424]"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask or command (e.g. lights out)..."
          className="flex-1 h-9 px-3 rounded-lg bg-[#080f1c] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="amber-btn h-9 w-9 rounded-lg flex items-center justify-center disabled:opacity-40 shrink-0"
          aria-label="Send command"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
};
