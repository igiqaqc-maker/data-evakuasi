import React, {useState} from 'react';
import {Download, Share, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'full';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({variant = 'compact'}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    if (variant === 'full') {
      return (
        <p className="text-sm text-emerald-700 font-medium">
          Aplikasi sudah terpasang dalam mode PWA Standalone di perangkat ini.
        </p>
      );
    }
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          variant === 'full' ? 'px-4 py-2.5 min-h-[44px] text-sm w-full sm:w-auto' : 'px-3 py-1.5 min-h-[36px] text-xs'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        Instal Aplikasi
      </button>
    );
  }

  if (isIOS || variant === 'full') {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            variant === 'full' ? 'px-4 py-2.5 min-h-[44px] text-sm w-full sm:w-auto' : 'px-3 py-1.5 min-h-[36px] text-xs'
          }`}
        >
          <Download className="w-4 h-4 shrink-0" />
          {isIOS ? 'Instal di iPhone / iPad' : 'Cara Instal ke Layar Utama'}
        </button>

        {showGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">
                  Instal Data Evakuasi (PWA)
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Tutup panduan"
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {isIOS ? (
                <ol className="space-y-2.5 text-sm text-slate-700 list-decimal pl-5">
                  <li>
                    Ketuk ikon <strong className="inline-flex items-center gap-1"><Share className="w-3.5 h-3.5" /> Bagikan (Share)</strong> pada bilah Safari.
                  </li>
                  <li>
                    Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
                  </li>
                  <li>Ketuk <strong>Tambah</strong> agar aplikasi dapat dibuka penuh saat offline.</li>
                </ol>
              ) : (
                <ol className="space-y-2.5 text-sm text-slate-700 list-decimal pl-5">
                  <li>
                    Buka menu browser (ikon titik tiga di pojok kanan atas Chrome/Edge).
                  </li>
                  <li>
                    Pilih <strong>Instal Aplikasi</strong> atau <strong>Tambahkan ke Layar Utama</strong>.
                  </li>
                  <li>
                    Setelah terpasang, aplikasi dapat dibuka langsung dari Home Screen meski tanpa koneksi internet.
                  </li>
                </ol>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full py-2.5 min-h-[44px] bg-slate-900 text-white text-sm font-semibold rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Mengerti
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
