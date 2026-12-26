import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

export const OfflineIndicator: React.FC = () => {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 px-3.5 py-2 rounded-lg bg-[#2B2010] border border-[#785315] text-xs text-[#FCD34D] shadow-xl flex items-center gap-2">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Офлайн-режим — локальный разбор .so доступен</span>
    </div>
  );
};
