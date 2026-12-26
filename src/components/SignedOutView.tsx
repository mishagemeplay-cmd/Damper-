import React from 'react';
import { FileCode2, HardDrive, Layers, TerminalSquare } from 'lucide-react';
import { GoogleSignInButton } from './GoogleSignInButton';
import { PWAInstallButton } from './PWAInstallButton';

interface SignedOutViewProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export const SignedOutView: React.FC<SignedOutViewProps> = ({
  onSignIn,
  isSigningIn,
  notice,
}) => {
  return (
    <div className="min-h-screen bg-[#0C0E12] text-[#E6E9EF] flex flex-col">
      <header className="h-16 px-6 md:px-10 border-b border-[#232936] flex items-center justify-between gap-8">
        <span className="font-display font-bold text-lg tracking-tight text-white whitespace-nowrap shrink-0">
          SO Dumper Studio
        </span>
        <div className="flex items-center gap-4 shrink-0">
          <span className="text-xs text-[#64748B] whitespace-nowrap shrink-0 hidden sm:inline">
            ELF32 · ELF64 · AArch64 · ARM · x86_64
          </span>
          <PWAInstallButton />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-6">
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white leading-[1.15] [text-wrap:balance]">
              Разбор библиотек .so в читаемый C/C++ код
            </h1>

            <p className="text-[15px] leading-relaxed text-[#94A3B8] max-w-xl">
              Загрузите нативную ELF-библиотеку с устройства или прямо из Google Drive. Приложение
              разбирает заголовки, секции, строки, деманглирует C++ и JNI символы, формирует
              заголовочный файл .h и помогает построить читаемую структуру кода с сохранением
              дампов обратно в облако.
            </p>

            <div className="pt-2 space-y-3">
              <div className="flex flex-wrap items-center gap-4">
                <GoogleSignInButton
                  onClick={onSignIn}
                  disabled={isSigningIn}
                  label={isSigningIn ? 'Подключение...' : 'Sign in with Google'}
                />
              </div>

              <p className="text-xs text-[#64748B]">
                Подключение открывает доступ к просмотру ваших .so файлов в Google Drive и
                сохранению готовых дампов в папку «SO Dumps».
              </p>

              {notice && (
                <div className="p-3 rounded-lg bg-[#2A1418] border border-[#5C222B] text-xs text-[#FCA5A5]">
                  {notice}
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#13161C] border border-[#232936] rounded-xl p-6 space-y-5">
            <h2 className="font-display text-sm font-semibold text-white">
              Возможности рабочего пространства
            </h2>

            <div className="divide-y divide-[#1E2430]">
              <div className="py-3.5 first:pt-0 flex items-start gap-3">
                <FileCode2 className="w-4 h-4 text-[#3B82F6] mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-medium text-[#E6E9EF]">Читаемый код и заголовки</div>
                  <div className="text-xs text-[#94A3B8] mt-0.5 leading-relaxed">
                    Генерация C/C++ .h прототипов, AI-реконструкция псевдокода и краткий обзор архитектуры модуля.
                  </div>
                </div>
              </div>

              <div className="py-3.5 flex items-start gap-3">
                <Layers className="w-4 h-4 text-[#3B82F6] mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-medium text-[#E6E9EF]">Деманглинг C++ и JNI</div>
                  <div className="text-xs text-[#94A3B8] mt-0.5 leading-relaxed">
                    Автоматическая расшифровка имён Itanium ABI (_Z...) и Android JNI-экспортов (Java_...).
                  </div>
                </div>
              </div>

              <div className="py-3.5 flex items-start gap-3">
                <TerminalSquare className="w-4 h-4 text-[#3B82F6] mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-medium text-[#E6E9EF]">Секции, строки и Hex</div>
                  <div className="text-xs text-[#94A3B8] mt-0.5 leading-relaxed">
                    Полная структура ELF, зависимости DT_NEEDED, извлечённые строки .rodata и просмотр байтов.
                  </div>
                </div>
              </div>

              <div className="py-3.5 last:pb-0 flex items-start gap-3">
                <HardDrive className="w-4 h-4 text-[#3B82F6] mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-medium text-[#E6E9EF]">Работа с Google Drive</div>
                  <div className="text-xs text-[#94A3B8] mt-0.5 leading-relaxed">
                    Загрузка .so файлов из облака и сохранение дампов .h, .cpp, .md и .json в один клик.
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="px-6 md:px-10 py-4 border-t border-[#1E2430] flex items-center justify-between text-xs text-[#64748B]">
        <span>SO Dumper Studio</span>
        <span>Автор: <span className="text-[#CBD5E1] font-medium">Grayp</span></span>
      </footer>
    </div>
  );
};
