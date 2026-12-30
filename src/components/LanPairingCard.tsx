import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Radar, RefreshCw, ShieldCheck, Trash2, Wifi } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import {
  fetchDiscoveredPeers,
  fetchPairedDevices,
  generatePairingPin,
  revokePairedDevice,
  type DiscoveredPeersResponse,
  type PairedDeviceItem,
  type PairingPinResponse,
} from '../lib/apiClient';

export function LanPairingCard() {
  const { t } = useI18n();
  const [discovery, setDiscovery] = useState<DiscoveredPeersResponse | null>(null);
  const [devices, setDevices] = useState<PairedDeviceItem[]>([]);
  const [pinInfo, setPinInfo] = useState<PairingPinResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [disc, dev] = await Promise.all([fetchDiscoveredPeers(), fetchPairedDevices()]);
      setDiscovery(disc);
      setDevices(dev.devices || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleGeneratePin = async () => {
    setError(null);
    try {
      const res = await generatePairingPin();
      setPinInfo(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleRevoke = async (deviceId: string) => {
    try {
      await revokePairedDevice(deviceId);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleCopyCmd = async () => {
    if (!pinInfo?.commandHint) return;
    await navigator.clipboard.writeText(pinInfo.commandHint).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-700" />
          <h3 className="text-sm font-semibold text-slate-900">{t('cluster.pairTitle')}</h3>
          {discovery?.mdnsActive && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-full bg-emerald-100 text-emerald-800">
              <Radar className="w-3 h-3" />
              mDNS {discovery.serviceType}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {t('common.refresh')}
          </button>
          <button
            type="button"
            onClick={() => void handleGeneratePin()}
            className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium bg-emerald-700 text-white rounded-md hover:bg-emerald-800"
          >
            <KeyRound className="w-3.5 h-3.5" />
            {t('cluster.pairGeneratePin')}
          </button>
        </div>
      </div>

      {discovery?.masterDeviceId && (
        <div className="text-[11px] text-slate-600 font-mono">
          {t('cluster.pairMasterId')}: <span className="font-semibold text-slate-900">{discovery.masterDeviceId}</span>
        </div>
      )}

      {error && <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">{error}</div>}

      {pinInfo && (
        <div className="bg-white border border-emerald-300 rounded-lg p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className="text-2xl font-mono font-bold tracking-[0.28em] text-emerald-800">
                {pinInfo.pin}
              </span>
              <span className="text-[11px] text-slate-500">{t('cluster.pairPinHint')}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyCmd()}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-900 text-white rounded-md"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copied ? t('common.copied') : t('common.copy')}
            </button>
          </div>
          <pre className="p-2 rounded bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto">
            <code>{pinInfo.commandHint}</code>
          </pre>
        </div>
      )}

      {devices.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-slate-700">{t('cluster.pairDevicesTitle')}</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {devices.map((d) => (
              <div
                key={d.deviceId}
                className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border bg-white ${
                  d.revoked ? 'opacity-50 border-slate-200' : d.online ? 'border-emerald-300' : 'border-slate-200'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 truncate">
                    <Wifi className={`w-3.5 h-3.5 ${d.online && !d.revoked ? 'text-emerald-600' : 'text-slate-400'}`} />
                    <span className="truncate">{d.name}</span>
                    {d.online && !d.revoked && (
                      <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-100 text-emerald-700">WS</span>
                    )}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate">{d.deviceId}</div>
                </div>
                {!d.revoked && (
                  <button
                    type="button"
                    onClick={() => void handleRevoke(d.deviceId)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded border border-rose-200 shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                    {t('cluster.pairRevoke')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {discovery && discovery.peers.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-700">{t('cluster.pairDiscoveredTitle')}</div>
          <div className="flex flex-wrap gap-2">
            {discovery.peers.map((p) => (
              <span
                key={p.deviceId}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] bg-white border border-slate-200 rounded-full text-slate-700"
              >
                <Radar className="w-3 h-3 text-emerald-600" />
                {p.name} ({p.host}:{p.port})
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
