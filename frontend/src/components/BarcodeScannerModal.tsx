import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, X, Keyboard } from 'lucide-react';

interface Props {
  open: boolean;
  title?: string;
  onClose: () => void;
  onScan: (code: string) => void;
}

export const BarcodeScannerModal: React.FC<Props> = ({ open, title = 'Scan Product Barcode', onClose, onScan }) => {
  const containerId = 'stowrithm-barcode-reader';
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const [error, setError] = useState('');
  const [manual, setManual] = useState('');

  useEffect(() => {
    if (!open) return;
    let active = true;
    const scanner = new Html5Qrcode(containerId);
    scannerRef.current = scanner;

    scanner
      .start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 140 } },
        (decodedText) => {
          if (!active) return;
          onScan(decodedText.trim());
          onClose();
        },
        () => {
          // ignore per-frame scan misses
        }
      )
      .catch(() => {
        if (active) {
          setError('Camera unavailable or permission blocked. Type the barcode or SKU below instead.');
        }
      });

    return () => {
      active = false;
      scanner
        .stop()
        .catch(() => undefined)
        .finally(() => {
          try {
            scanner.clear();
          } catch {
            // ignore cleanup errors
          }
        });
    };
  }, [open, onClose, onScan]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="glass-card rounded-2xl max-w-md w-full p-5 border border-amber-500/40 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold text-white flex items-center gap-2">
            <Camera className="w-4 h-4 text-amber-400" /> {title}
          </h3>
          <button type="button" onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div id={containerId} className="w-full min-h-[200px] rounded-xl overflow-hidden bg-slate-950 border border-slate-700/50" />

        {error && (
          <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl p-2.5">
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (manual.trim()) {
              onScan(manual.trim());
              setManual('');
              onClose();
            }
          }}
          className="space-y-2 pt-2 border-t border-slate-800"
        >
          <label className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <Keyboard className="w-3.5 h-3.5" /> Or enter barcode / SKU manually
          </label>
          <div className="flex gap-2">
            <input
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="e.g. SKU-1001 or 8901425001001"
              className="flex-1 h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-amber-500/60"
            />
            <button type="submit" className="amber-btn px-4 h-9 rounded-lg text-xs">
              Look Up
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
