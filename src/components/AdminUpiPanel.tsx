import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Copy,
  Eye,
  Upload,
  Camera,
  Loader2,
  RefreshCw,
  Search,
  X,
  Save,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { authFetch } from '../lib/firebase';
import { QrScannerModal } from './QrScannerModal';
import {
  buildUpiDeepLink,
  compressImageToDataUrl,
  isValidUpiId,
  type ParsedUpiPayload,
} from '../utils/upi';
import type { AdminPaymentOrderItem } from '../types/app';
import { formatRelativeDate } from '../utils/chatUtils';

interface AdminUpiPanelProps {
  onNotify: (message: string, type?: 'info' | 'success' | 'error') => void;
  onOrdersChanged?: () => void;
}

type StatusTab = 'pending_verification' | 'paid' | 'rejected' | 'all';

export const AdminUpiPanel: React.FC<AdminUpiPanelProps> = ({
  onNotify,
  onOrdersChanged,
}) => {
  const [upiId, setUpiId] = useState('');
  const [payeeName, setPayeeName] = useState('Aetheris AI');
  const [instructions, setInstructions] = useState('');
  const [merchantQrDataUrl, setMerchantQrDataUrl] = useState<string | null>(null);
  const [previewQr, setPreviewQr] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [scannerOpen, setScannerOpen] = useState(false);
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);

  const [orders, setOrders] = useState<AdminPaymentOrderItem[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [statusFilter, setStatusFilter] = useState<StatusTab>('pending_verification');
  const [search, setSearch] = useState('');
  const [reviewingId, setReviewingId] = useState<number | null>(null);
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [proofModalOrder, setProofModalOrder] = useState<AdminPaymentOrderItem | null>(null);

  const loadSettings = useCallback(async () => {
    setLoadingSettings(true);
    try {
      const res = await authFetch('/api/admin/upi-settings');
      if (res.ok) {
        const json = await res.json();
        const cfg = json.upiConfig;
        if (cfg) {
          setUpiId(cfg.upiId || '');
          setPayeeName(cfg.payeeName || 'Aetheris AI');
          setInstructions(cfg.instructions || '');
          setMerchantQrDataUrl(cfg.merchantQrDataUrl || null);
        }
      }
    } catch {
      onNotify('Failed to load UPI configuration.', 'error');
    } finally {
      setLoadingSettings(false);
    }
  }, [onNotify]);

  const loadOrders = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const params = new URLSearchParams({ status: statusFilter });
      if (search.trim()) params.set('search', search.trim());
      const res = await authFetch(`/api/admin/payment-orders?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load payment orders.');
      setOrders(Array.isArray(json.orders) ? json.orders : []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load orders.', 'error');
    } finally {
      setLoadingOrders(false);
    }
  }, [onNotify, search, statusFilter]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadOrders();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadOrders]);

  const previewLink = useMemo(() => {
    if (!upiId.trim() || !isValidUpiId(upiId)) return '';
    return buildUpiDeepLink({
      upiId,
      payeeName: payeeName || 'Aetheris AI',
      amountInr: 150,
      note: 'Aetheris Plus Preview',
    });
  }, [payeeName, upiId]);

  useEffect(() => {
    let active = true;
    if (!previewLink) {
      setPreviewQr('');
      return;
    }
    QRCode.toDataURL(previewLink, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 240,
      color: { dark: '#050914', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setPreviewQr(url);
      })
      .catch(() => {
        if (active) setPreviewQr('');
      });
    return () => {
      active = false;
    };
  }, [previewLink]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = upiId.trim();
    if (cleanId && !isValidUpiId(cleanId)) {
      onNotify('Enter a valid UPI ID (example: rohitroy@okaxis).', 'error');
      return;
    }
    if (!cleanId && !merchantQrDataUrl) {
      onNotify('Provide a UPI ID or upload a merchant QR code.', 'error');
      return;
    }
    setSavingSettings(true);
    try {
      const res = await authFetch('/api/admin/upi-settings', {
        method: 'PUT',
        body: JSON.stringify({
          upiId: cleanId,
          payeeName: payeeName.trim() || 'Aetheris AI',
          instructions: instructions.trim(),
          merchantQrDataUrl: merchantQrDataUrl || '',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not save UPI settings.');
      onNotify('Owner UPI details saved! Checkout QR updated live.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleMerchantQrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, {
        maxWidth: 720,
        maxHeight: 720,
        quality: 0.9,
      });
      setMerchantQrDataUrl(dataUrl);
      onNotify('Merchant QR loaded. Click Save UPI Details to apply.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load QR image.', 'error');
    }
  };

  const handleAdminQrScanned = (parsed: ParsedUpiPayload) => {
    setUpiId(parsed.upiId);
    if (parsed.payeeName) setPayeeName(parsed.payeeName);
    onNotify(`Filled UPI ID: ${parsed.upiId}`, 'success');
  };

  const handleReview = async (orderId: number, decision: 'approve' | 'reject', notes?: string) => {
    setReviewingId(orderId);
    try {
      const res = await authFetch(`/api/admin/payment-orders/${orderId}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, reviewNotes: notes || '' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Review failed.');
      onNotify(
        decision === 'approve'
          ? 'Payment approved! Plan unlocked for 30 days.'
          : 'Payment marked as rejected.',
        decision === 'approve' ? 'success' : 'info',
      );
      setRejectingId(null);
      setRejectReason('');
      setProofModalOrder(null);
      await loadOrders();
      onOrdersChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update order.', 'error');
    } finally {
      setReviewingId(null);
    }
  };

  const copyUtr = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`Copied ${text}`, 'success');
    } catch {
      onNotify(text, 'info');
    }
  };

  const displayedQr = merchantQrDataUrl || previewQr;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Owner UPI Setup Card */}
      <section className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-[#0E1729]">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#0B1B3B]/8 dark:border-slate-800">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0B1B3B] sm:text-base dark:text-white">
              Owner UPI Receiving Account
            </h2>
            <p className="text-[11.5px] text-[#4A5D80] dark:text-slate-400">
              Customers send ₹150 (Plus) or ₹450 (Pro) directly to this UPI ID or QR code.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#2563EB]/25 bg-[#EAF1FC] px-3 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DCE7FA] dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-200"
          >
            <Camera className="h-3.5 w-3.5" />
            Scan My QR
          </button>
        </div>

        {loadingSettings ? (
          <div className="flex items-center gap-2 py-6 text-xs text-[#647899]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading UPI settings...
          </div>
        ) : (
          <form onSubmit={handleSaveSettings} className="mt-4 grid gap-4 md:grid-cols-[1fr_200px]">
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="admin-upi-id" className="block text-xs font-semibold text-[#0B1B3B] dark:text-slate-200">
                    Your UPI ID
                  </label>
                  <input
                    id="admin-upi-id"
                    type="text"
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="yourname@okaxis"
                    className="h-10 w-full rounded-xl border border-[#0B1B3B]/15 bg-[#F8FBFF] px-3 font-mono text-[15px] text-[#0B1B3B] focus:border-[#2563EB] focus:outline-none sm:text-xs dark:border-slate-700 dark:bg-[#060C18] dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="admin-payee-name" className="block text-xs font-semibold text-[#0B1B3B] dark:text-slate-200">
                    Payee Display Name
                  </label>
                  <input
                    id="admin-payee-name"
                    type="text"
                    value={payeeName}
                    onChange={(e) => setPayeeName(e.target.value)}
                    placeholder="Rohit Roy · Aetheris AI"
                    className="h-10 w-full rounded-xl border border-[#0B1B3B]/15 bg-[#F8FBFF] px-3 text-[15px] text-[#0B1B3B] focus:border-[#2563EB] focus:outline-none sm:text-xs dark:border-slate-700 dark:bg-[#060C18] dark:text-white"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="admin-upi-notes" className="block text-xs font-semibold text-[#0B1B3B] dark:text-slate-200">
                  Short Checkout Note (optional)
                </label>
                <input
                  id="admin-upi-notes"
                  type="text"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="e.g. Pay exact amount and upload screenshot with 12-digit UTR."
                  className="h-10 w-full rounded-xl border border-[#0B1B3B]/15 bg-[#F8FBFF] px-3 text-[15px] text-[#0B1B3B] focus:border-[#2563EB] focus:outline-none sm:text-xs dark:border-slate-700 dark:bg-[#060C18] dark:text-white"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  ref={qrFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => void handleMerchantQrUpload(e)}
                />
                <button
                  type="button"
                  onClick={() => qrFileInputRef.current?.click()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#0B1B3B]/12 bg-[#F6F9FD] px-3 text-xs font-semibold text-[#0B1B3B] hover:bg-[#EAF1FC] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {merchantQrDataUrl ? 'Replace Custom QR' : 'Upload Custom QR'}
                </button>
                {merchantQrDataUrl && (
                  <button
                    type="button"
                    onClick={() => setMerchantQrDataUrl(null)}
                    className="inline-flex h-10 items-center gap-1 rounded-xl border border-red-200 px-3 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Use Auto QR
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#4F46E5] px-4 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-60"
                >
                  {savingSettings ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Save UPI Details
                </button>
              </div>
            </div>

            <div className="flex flex-col items-center justify-center rounded-2xl border border-[#0B1B3B]/10 bg-white p-3 text-center">
              {displayedQr ? (
                <img
                  src={displayedQr}
                  alt="Customer UPI QR preview"
                  className="h-36 w-36 object-contain"
                />
              ) : (
                <div className="flex h-36 w-36 items-center justify-center rounded-xl bg-[#F4F8FF] p-3 text-[11px] text-[#647899]">
                  Enter UPI ID or upload QR to preview
                </div>
              )}
              <span className="mt-1.5 text-[10px] font-semibold text-slate-600">
                {merchantQrDataUrl ? 'Custom Merchant QR' : 'Auto Dynamic QR (₹150 / ₹450)'}
              </span>
            </div>
          </form>
        )}
      </section>

      {/* Verification Review Queue */}
      <section className="overflow-hidden rounded-2xl border border-[#0B1B3B]/10 bg-white dark:border-slate-800 dark:bg-[#0E1729]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0B1B3B]/8 px-4 py-3.5 sm:px-5 dark:border-slate-800">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0B1B3B] sm:text-base dark:text-white">
              Payment Verification Queue
            </h2>
            <p className="text-[11px] text-[#647899] dark:text-slate-400">
              Match the 12-digit UTR and screenshot with your bank/UPI app before approving.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7B8EAD]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search UTR, email, order..."
                className="h-9 w-44 rounded-xl border border-[#0B1B3B]/12 bg-[#F6F9FD] pl-8 pr-3 text-xs text-[#0B1B3B] focus:border-[#2563EB] focus:outline-none sm:w-56 dark:border-slate-700 dark:bg-[#060C18] dark:text-white"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadOrders()}
              aria-label="Refresh queue"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#0B1B3B]/12 text-[#4A5D80] hover:bg-[#EAF1FC] dark:border-slate-700 dark:text-slate-300"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingOrders ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Segmented Filter Tabs */}
        <div className="flex gap-1 overflow-x-auto border-b border-[#0B1B3B]/8 bg-[#F8FBFF] px-4 py-2 sm:px-5 dark:border-slate-800 dark:bg-[#0A1120]">
          {(
            [
              { id: 'pending_verification', label: 'Pending' },
              { id: 'paid', label: 'Approved' },
              { id: 'rejected', label: 'Rejected' },
              { id: 'all', label: 'All' },
            ] as Array<{ id: StatusTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === tab.id
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[#4A5D80] hover:bg-[#EAF1FC] dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {loadingOrders && orders.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#647899]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading payment orders...
          </div>
        ) : orders.length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-[#647899] dark:text-slate-400">
            No {statusFilter === 'pending_verification' ? 'pending' : statusFilter} payments found.
          </p>
        ) : (
          <div className="divide-y divide-[#0B1B3B]/8 dark:divide-slate-800">
            {orders.map((ord) => (
              <div key={ord.id} className="space-y-2.5 px-4 py-3.5 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#0B1B3B] dark:text-white">
                        {ord.orderCode}
                      </span>
                      <span className="text-xs font-semibold text-[#1D4ED8] capitalize dark:text-sky-300">
                        Aetheris {ord.plan} · ₹{ord.amountInr}
                      </span>
                      {ord.status === 'pending_verification' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:text-amber-300">
                          <Clock className="h-3 w-3" /> Pending
                        </span>
                      )}
                      {ord.status === 'paid' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" /> Approved
                        </span>
                      )}
                      {ord.status === 'rejected' && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-red-700 dark:text-red-300">
                          <XCircle className="h-3 w-3" /> Rejected
                        </span>
                      )}
                    </div>
                    <div className="text-[11.5px] text-[#4A5D80] dark:text-slate-300">
                      {ord.userName ? `${ord.userName} · ` : ''}
                      {ord.userEmail} · {formatRelativeDate(ord.submittedAt || ord.createdAt)}
                    </div>
                    {ord.utrNumber && (
                      <div className="flex items-center gap-2 pt-0.5">
                        <span className="font-mono text-xs font-semibold tabular-nums text-[#0B1B3B] dark:text-slate-100">
                          UTR: {ord.utrNumber}
                        </span>
                        <button
                          type="button"
                          onClick={() => void copyUtr(ord.utrNumber!)}
                          aria-label="Copy UTR"
                          className="inline-flex h-6 items-center gap-1 rounded-md bg-[#EDF3FB] px-1.5 text-[10px] font-semibold text-[#1D4ED8] hover:bg-[#DCE7FA] dark:bg-slate-800 dark:text-sky-300"
                        >
                          <Copy className="h-2.5 w-2.5" />
                          Copy
                        </button>
                      </div>
                    )}
                    {ord.reviewNotes && (
                      <p className="text-[11px] text-[#647899] dark:text-slate-400">
                        Note: {ord.reviewNotes}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {ord.proofImageData && (
                      <button
                        type="button"
                        onClick={() => setProofModalOrder(ord)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#0B1B3B]/12 bg-[#F6F9FD] px-3 text-xs font-semibold text-[#0B1B3B] hover:bg-[#EAF1FC] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Proof
                      </button>
                    )}
                    {ord.status !== 'paid' && (
                      <button
                        type="button"
                        disabled={reviewingId === ord.id}
                        onClick={() => void handleReview(ord.id, 'approve')}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve
                      </button>
                    )}
                    {ord.status === 'pending_verification' && (
                      <button
                        type="button"
                        disabled={reviewingId === ord.id}
                        onClick={() => {
                          setRejectingId(rejectingId === ord.id ? null : ord.id);
                          setRejectReason('');
                        }}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-red-200 px-3 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-300 dark:hover:bg-red-950/30"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    )}
                  </div>
                </div>

                {rejectingId === ord.id && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Reason (e.g. UTR not found in bank statement)"
                      className="h-9 flex-1 min-w-[200px] rounded-xl border border-red-200 bg-red-50/40 px-3 text-xs text-[#0B1B3B] focus:border-red-400 focus:outline-none dark:border-red-900/50 dark:bg-red-950/20 dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={reviewingId === ord.id}
                      onClick={() => void handleReview(ord.id, 'reject', rejectReason.trim())}
                      className="h-9 rounded-xl bg-red-600 px-3.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      Confirm Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Proof Screenshot Lightbox */}
      <AnimatePresence>
        {proofModalOrder && (
          <motion.div
            key="proof-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-6"
            onClick={() => setProofModalOrder(null)}
          >
            <motion.div
              key="proof-dialog"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0A1224] text-white shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                <div className="min-w-0">
                  <div className="truncate font-mono text-xs font-bold">
                    {proofModalOrder.orderCode} · ₹{proofModalOrder.amountInr} ({proofModalOrder.plan})
                  </div>
                  <div className="font-mono text-[11px] text-sky-300">
                    UTR: {proofModalOrder.utrNumber || '—'} · {proofModalOrder.userEmail}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setProofModalOrder(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 overflow-auto bg-black/40 p-3 flex items-center justify-center">
                {proofModalOrder.proofImageData && (
                  <img
                    src={proofModalOrder.proofImageData}
                    alt={`Payment screenshot for order ${proofModalOrder.orderCode}`}
                    className="max-h-[65dvh] w-auto rounded-xl object-contain"
                  />
                )}
              </div>
              {proofModalOrder.status !== 'paid' && (
                <div className="flex items-center justify-end gap-2 border-t border-white/10 px-4 py-3">
                  <button
                    type="button"
                    disabled={reviewingId === proofModalOrder.id}
                    onClick={() => void handleReview(proofModalOrder.id, 'approve')}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Approve &amp; Activate
                  </button>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <QrScannerModal
        open={scannerOpen}
        title="Scan Your Merchant UPI QR"
        subtitle="Scan your GPay, PhonePe, or Paytm QR code to auto-fill your receiving UPI ID."
        onClose={() => setScannerOpen(false)}
        onDetected={handleAdminQrScanned}
      />
    </div>
  );
};
