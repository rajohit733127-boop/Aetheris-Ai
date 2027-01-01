import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Crown,
  Sparkles,
  Lock,
  Receipt,
  ArrowRight,
  Loader2,
  ShieldCheck,
  X,
  CheckCircle2,
  Copy,
  Camera,
  Upload,
  Clock,
  AlertCircle,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { authFetch } from '../lib/firebase';
import { AetherisLogo } from './AetherisLogo';
import { QrScannerModal } from './QrScannerModal';
import { JuspayDemoModal } from './JuspayDemoModal';
import {
  buildUpiDeepLink,
  compressImageToDataUrl,
  isValidUpiId,
  UTR_REGEX,
  type ParsedUpiPayload,
} from '../utils/upi';
import type {
  PaymentOrderItem,
  PlanCardItem,
  SubscriptionInfo,
  SubscriptionPlan,
  UpiPaymentConfig,
} from '../types/app';
import { formatRelativeDate } from '../utils/chatUtils';

interface PricingViewProps {
  isAuthenticated: boolean;
  userEmail?: string;
  subscription: SubscriptionInfo;
  preselectedPlan?: 'plus' | 'pro' | null;
  onSubscriptionUpdated: (sub: SubscriptionInfo) => void;
  onStartChatWithModel: (modelId: string) => void;
  onOpenAuth: (notice?: string) => void;
  onNotify: (message: string, type?: 'info' | 'success' | 'error') => void;
}

const DEFAULT_PLANS: PlanCardItem[] = [
  {
    id: 'free',
    name: 'Free',
    priceInr: 0,
    billingCycle: 'forever',
    tagline: 'Fast everyday AI chat, coding, search, and image design.',
    features: [
      'Aetheris Flash Lite, 3 Flash, 3.1 Flash Lite & 3.5 Flash',
      'Up to 5,000 daily messages across Free models + keyless image design',
      'Reasoning, Coding, Study, Search, Maps & Plugins',
      'Web Speech voice input & cloud-synced conversations',
    ],
    models: [
      { modelId: 'gemini-3.5-flash-lite', displayName: 'Aetheris Flash Lite' },
      { modelId: 'gemini-3-flash-preview', displayName: 'Aetheris 3 Flash' },
      { modelId: 'gemini-3.1-flash-lite', displayName: 'Aetheris 3.1 Flash Lite' },
      { modelId: 'gemini-3.5-flash', displayName: 'Aetheris 3.5 Flash' },
    ],
  },
  {
    id: 'plus',
    name: 'Plus',
    priceInr: 150,
    billingCycle: 'month',
    tagline: 'Unlock Helium & Hydrogen for smarter daily speed and reasoning.',
    features: [
      'Everything in Free + 10,000 daily Plus messages',
      'Aetheris Helium — balanced speed & deep insight',
      'Aetheris Hydrogen — high-depth analytical workflows',
      '300 daily Deep Research runs & priority routing',
    ],
    models: [
      { modelId: 'gemini-helium', displayName: 'Aetheris Helium', highlight: 'Plus' },
      { modelId: 'gemini-4-hydrogen', displayName: 'Aetheris Hydrogen', highlight: 'Plus' },
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    priceInr: 450,
    billingCycle: 'month',
    tagline: 'Full flagship access including Carbon & Neon for maximum intelligence.',
    features: [
      'Everything in Plus (includes Helium & Hydrogen)',
      'Aetheris Carbon & Neon — flagship reasoning & coding',
      '25,000 daily Pro messages + 200 Deep Research Max runs',
      'Highest throughput headroom & priority fallback reliability',
    ],
    models: [
      { modelId: 'gemini-4-carbon', displayName: 'Aetheris Carbon', highlight: 'Pro' },
      { modelId: 'gemini-4-neon', displayName: 'Aetheris Neon', highlight: 'Pro' },
    ],
  },
];

interface ActiveOrderSession {
  orderCode: string;
  verificationToken: string;
  plan: 'plus' | 'pro';
  amountInr: number;
  gatewayMode: 'juspay' | 'razorpay' | 'upi_manual' | 'sandbox';
  isResubmit?: boolean;
}

export const PricingView: React.FC<PricingViewProps> = ({
  isAuthenticated,
  userEmail,
  subscription,
  preselectedPlan,
  onSubscriptionUpdated,
  onStartChatWithModel,
  onOpenAuth,
  onNotify,
}) => {
  const [plans, setPlans] = useState<PlanCardItem[]>(DEFAULT_PLANS);
  const [gatewayMode, setGatewayMode] = useState<'juspay' | 'razorpay' | 'upi_manual' | 'sandbox'>(
    subscription.gatewayMode || 'upi_manual',
  );
  const [upiConfig, setUpiConfig] = useState<UpiPaymentConfig>({
    upiId: '',
    payeeName: 'Aetheris AI',
    merchantQrDataUrl: null,
    instructions: '',
    configured: false,
  });
  const [orders, setOrders] = useState<PaymentOrderItem[]>([]);
  const [loadingBilling, setLoadingBilling] = useState(false);

  const [checkoutPlan, setCheckoutPlan] = useState<'plus' | 'pro' | null>(null);
  const [orderSession, setOrderSession] = useState<ActiveOrderSession | null>(null);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [submittingProof, setSubmittingProof] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [submittedOrder, setSubmittedOrder] = useState<PaymentOrderItem | null>(null);

  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [juspayDemoPlan, setJuspayDemoPlan] = useState<'plus' | 'pro' | null>(null);

  // Proof submission state
  const [utrNumber, setUtrNumber] = useState('');
  const [payerUpiId, setPayerUpiId] = useState('');
  const [proofImageData, setProofImageData] = useState('');
  const [proofFileName, setProofFileName] = useState('');
  const [compressingProof, setCompressingProof] = useState(false);
  const proofInputRef = useRef<HTMLInputElement | null>(null);

  const loadPlansAndBilling = useCallback(async () => {
    setLoadingBilling(true);
    try {
      const plansRes = await fetch('/api/billing/plans');
      if (plansRes.ok) {
        const json = await plansRes.json();
        if (Array.isArray(json.plans) && json.plans.length > 0) setPlans(json.plans);
        if (json.gatewayMode) setGatewayMode(json.gatewayMode);
        if (json.upiConfig) setUpiConfig(json.upiConfig);
      }
      if (isAuthenticated) {
        const subRes = await authFetch('/api/billing/subscription');
        if (subRes.ok) {
          const json = await subRes.json();
          if (json.subscription) onSubscriptionUpdated(json.subscription);
          if (Array.isArray(json.orders)) setOrders(json.orders);
          if (json.gatewayMode) setGatewayMode(json.gatewayMode);
          if (json.upiConfig) setUpiConfig(json.upiConfig);
        }
      }
    } catch {
      // Keep current state on transient network failure
    } finally {
      setLoadingBilling(false);
    }
  }, [isAuthenticated, onSubscriptionUpdated]);

  useEffect(() => {
    void loadPlansAndBilling();
  }, [loadPlansAndBilling]);

  // Auto-verify Juspay redirect return (?view=billing&juspay=return&order_id=...)
  useEffect(() => {
    if (!isAuthenticated || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const jpState = params.get('juspay');
    const jpOrderId = params.get('order_id');
    if (!jpState) return;
    window.history.replaceState({}, '', window.location.pathname);

    if (jpState === 'invalid_sig') {
      onNotify('Payment signature verification failed. Please contact support or retry.', 'error');
      return;
    }
    if (jpState === 'return' && jpOrderId) {
      void (async () => {
        try {
          const res = await authFetch('/api/billing/juspay/verify', {
            method: 'POST',
            body: JSON.stringify({ orderCode: jpOrderId }),
          });
          const data = await res.json();
          if (res.ok && data.ok && data.subscription) {
            onSubscriptionUpdated(data.subscription);
            onNotify(`Payment verified via Juspay! Aetheris ${data.subscription.plan.toUpperCase()} is now active.`, 'success');
            void loadPlansAndBilling();
          } else {
            onNotify(data.error || `Order status: ${data.status || 'Pending'}. Refresh once completed.`, 'info');
          }
        } catch {
          onNotify('Could not confirm Juspay payment status right now. Click Check Status shortly.', 'error');
        }
      })();
    }
  }, [isAuthenticated, loadPlansAndBilling, onNotify, onSubscriptionUpdated]);

  useEffect(() => {
    if (preselectedPlan) {
      setCheckoutPlan(preselectedPlan);
      setSubmittedOrder(null);
      setCheckoutError(null);
    }
  }, [preselectedPlan]);

  const upiDeepLink = useMemo(() => {
    if (!orderSession || !upiConfig.upiId) return '';
    return buildUpiDeepLink({
      upiId: upiConfig.upiId,
      payeeName: upiConfig.payeeName || 'Aetheris AI',
      amountInr: orderSession.amountInr,
      note: `Aetheris ${orderSession.plan === 'pro' ? 'Pro' : 'Plus'} ${orderSession.orderCode}`,
    });
  }, [orderSession, upiConfig.payeeName, upiConfig.upiId]);

  useEffect(() => {
    let active = true;
    if (!upiDeepLink) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(upiDeepLink, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
      color: { dark: '#050914', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [upiDeepLink]);

  const resetProofForm = () => {
    setUtrNumber('');
    setPayerUpiId('');
    setProofImageData('');
    setProofFileName('');
    setCheckoutError(null);
  };

  const beginCheckout = async (plan: 'plus' | 'pro') => {
    if (!isAuthenticated) {
      onOpenAuth(`Sign in to subscribe to Aetheris ${plan === 'pro' ? 'Pro (₹450/mo)' : 'Plus (₹150/mo)'}.`);
      return;
    }
    setCheckoutPlan(plan);
    setSubmittedOrder(null);
    resetProofForm();
    setOrderSession(null);
    setCreatingOrder(true);
    try {
      const res = await authFetch('/api/billing/orders', {
        method: 'POST',
        body: JSON.stringify({ plan, paymentMethod: gatewayMode === 'juspay' ? 'juspay' : 'upi' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not initialize checkout.');

      // Live Juspay HyperCheckout redirect (validated strictly as HTTPS)
      if (json.gatewayMode === 'juspay' && typeof json.juspayPaymentUrl === 'string' && /^https:\/\//i.test(json.juspayPaymentUrl)) {
        window.location.assign(json.juspayPaymentUrl);
        return;
      }

      setOrderSession({
        orderCode: json.order.orderCode,
        verificationToken: json.verificationToken,
        plan,
        amountInr: json.amountInr,
        gatewayMode: json.gatewayMode,
      });
      if (json.upiConfig) setUpiConfig(json.upiConfig);
      setGatewayMode(json.gatewayMode);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start checkout.';
      setCheckoutError(msg);
      onNotify(msg, 'error');
    } finally {
      setCreatingOrder(false);
    }
  };

  const beginResubmit = (ord: PaymentOrderItem) => {
    resetProofForm();
    setSubmittedOrder(null);
    setCheckoutPlan(ord.plan);
    setOrderSession({
      orderCode: ord.orderCode,
      verificationToken: '',
      plan: ord.plan,
      amountInr: ord.amountInr,
      gatewayMode: 'upi_manual',
      isResubmit: true,
    });
    setUtrNumber(ord.utrNumber || '');
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUpi(true);
      onNotify(`${label} copied.`, 'success');
      setTimeout(() => setCopiedUpi(false), 1800);
    } catch {
      onNotify(`Copy manually: ${text}`, 'info');
    }
  };

  const handleProofSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCheckoutError(null);
    setCompressingProof(true);
    try {
      const dataUrl = await compressImageToDataUrl(file, {
        maxWidth: 1120,
        maxHeight: 1600,
        quality: 0.84,
      });
      setProofImageData(dataUrl);
      setProofFileName(file.name);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Could not process screenshot.');
    } finally {
      setCompressingProof(false);
    }
  };

  const handleQrDetected = (parsed: ParsedUpiPayload) => {
    setPayerUpiId(parsed.upiId);
    onNotify(`Scanned UPI ID: ${parsed.upiId}`, 'success');
  };

  const handleSubmitUpiProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderSession) return;
    setCheckoutError(null);

    const cleanUtr = utrNumber.replace(/\D/g, '');
    if (!UTR_REGEX.test(cleanUtr)) {
      setCheckoutError('Enter the exact 12-digit UTR / Reference number from your payment app.');
      return;
    }
    const cleanPayer = payerUpiId.trim();
    if (cleanPayer && !isValidUpiId(cleanPayer)) {
      setCheckoutError('Your UPI ID looks invalid (example: name@okaxis or name@ybl).');
      return;
    }
    if (!proofImageData) {
      setCheckoutError('Please attach a screenshot of your completed UPI payment.');
      return;
    }

    setSubmittingProof(true);
    try {
      const res = await authFetch('/api/billing/upi-submit', {
        method: 'POST',
        body: JSON.stringify({
          orderCode: orderSession.orderCode,
          verificationToken: orderSession.verificationToken,
          utrNumber: cleanUtr,
          payerUpiId: cleanPayer || undefined,
          proofImageData,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not submit verification proof.');

      setSubmittedOrder(json.order);
      setCheckoutPlan(null);
      setOrderSession(null);
      resetProofForm();
      onNotify('Payment proof submitted for verification!', 'success');
      void loadPlansAndBilling();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to submit payment proof.';
      setCheckoutError(msg);
      onNotify(msg, 'error');
    } finally {
      setSubmittingProof(false);
    }
  };

  const handleCancelSubscription = async () => {
    setCancelling(true);
    try {
      const res = await authFetch('/api/billing/cancel', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not cancel subscription.');
      onSubscriptionUpdated(json.subscription);
      onNotify('Subscription cancelled. You are now on the Free plan.', 'info');
      void loadPlansAndBilling();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cancellation failed.', 'error');
    } finally {
      setCancelling(false);
    }
  };

  const formatExpiryDate = (iso?: string | null) => {
    if (!iso) return '—';
    return new Date(iso).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  };

  const currentPlan: SubscriptionPlan = subscription.plan || 'free';
  const pendingOrders = orders.filter((o) => o.status === 'pending_verification');
  const displayQrSrc = upiConfig.merchantQrDataUrl || qrDataUrl;

  const renderStatusLabel = (status: PaymentOrderItem['status']) => {
    if (status === 'paid') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 whitespace-nowrap dark:text-emerald-300">
          <CheckCircle2 className="h-3 w-3" />
          Approved
        </span>
      );
    }
    if (status === 'pending_verification') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 whitespace-nowrap dark:text-amber-300">
          <Clock className="h-3 w-3" />
          Pending Review
        </span>
      );
    }
    if (status === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-red-700 whitespace-nowrap dark:text-red-300">
          <AlertCircle className="h-3 w-3" />
          Rejected
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-slate-700 whitespace-nowrap dark:text-slate-300">
        Awaiting Proof
      </span>
    );
  };

  return (
    <div className="h-full overflow-y-auto overscroll-contain px-2.5 py-3 sm:px-4 sm:py-5 md:px-6">
      <div className="mx-auto max-w-6xl space-y-3.5 pb-6 sm:space-y-5 sm:pb-8">
        {/* Compact Hero Banner */}
        <div className="relative overflow-hidden rounded-2xl border border-[#2563EB]/25 bg-[#050914] p-3.5 text-white shadow-[0_14px_38px_rgba(37,99,235,0.18)] sm:rounded-3xl sm:p-5 dark:border-white/12">
          <img
            src="/aetheris-banner.jpg"
            alt="Aetheris AI Plans & Billing banner"
            referrerPolicy="no-referrer"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-right opacity-85"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#050914]/94 via-[#050914]/72 to-[#050914]/30" />
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2.5 sm:gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <AetherisLogo size={24} className="[&_span:last-child]:text-white [&_span:last-child]:bg-none" />
                <span className="text-[11px] font-medium text-sky-200/90">
                  Plans &amp; Billing · UPI Verified
                </span>
              </div>
              <h1 className="mt-1.5 font-display text-lg font-bold tracking-tight text-white [text-wrap:balance] sm:text-2xl">
                Unlock Helium, Hydrogen, Carbon &amp; Neon
              </h1>
              <p className="mt-0.5 max-w-xl text-[11.5px] text-slate-200/90 sm:text-xs">
                Pay securely via UPI ID or QR scanner, submit your 12-digit UTR &amp; screenshot, and get verified in the Admin Dashboard.
              </p>
            </div>

            <div className="flex flex-col items-start gap-1.5 sm:items-end">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/12 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
                <Sparkles className="h-3 w-3 text-sky-300" />
                {currentPlan.toUpperCase()} Plan
                {currentPlan !== 'free' && subscription.currentPeriodEnd && (
                  <span className="font-normal opacity-85">
                    · till {formatExpiryDate(subscription.currentPeriodEnd)}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-slate-200/85">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3 w-3 text-emerald-400" />
                  <span>
                    {gatewayMode === 'juspay'
                      ? 'Secured by Juspay HyperCheckout'
                      : gatewayMode === 'razorpay'
                      ? 'Razorpay Live Checkout'
                      : upiConfig.configured
                      ? `Pay to ${upiConfig.payeeName || 'Aetheris AI'} · Juspay-ready`
                      : 'Juspay-ready · Owner UPI ready in Admin'}
                  </span>
                </span>
                {gatewayMode !== 'juspay' && (
                  <button
                    type="button"
                    onClick={() => setJuspayDemoPlan('pro')}
                    className="inline-flex items-center gap-1 rounded-full border border-sky-300/35 bg-sky-400/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-sky-100 backdrop-blur-md transition-colors hover:bg-sky-400/25"
                  >
                    Preview Juspay Demo
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Pending / Submitted Confirmation Banner */}
        {(submittedOrder || pendingOrders.length > 0) && (
          <div className="rounded-2xl border border-amber-300/60 bg-amber-50/90 p-3.5 sm:p-4 dark:border-amber-500/30 dark:bg-amber-950/35">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <Clock className="mt-0.5 h-4.5 w-4.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="text-xs">
                  <div className="font-display font-bold text-amber-950 dark:text-amber-100">
                    {submittedOrder
                      ? `Verification Submitted — Order ${submittedOrder.orderCode}`
                      : `${pendingOrders.length} Payment${pendingOrders.length === 1 ? '' : 's'} Pending Verification`}
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-amber-900/90 dark:text-amber-200/90">
                    UTR <span className="font-mono font-semibold tabular-nums">{submittedOrder?.utrNumber || pendingOrders[0]?.utrNumber}</span> is under review. Your plan unlocks right after the owner verifies your transfer.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadPlansAndBilling()}
                disabled={loadingBilling}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-400/50 bg-white/80 px-3 text-[11px] font-semibold text-amber-900 hover:bg-white dark:border-amber-400/30 dark:bg-amber-900/40 dark:text-amber-100"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingBilling ? 'animate-spin' : ''}`} />
                Check Status
              </button>
            </div>
          </div>
        )}

        {/* 3 Compact Plan Cards */}
        <div className="grid gap-2.5 sm:gap-4 lg:grid-cols-3">
          {plans.map((plan) => {
            const isCurrent = currentPlan === plan.id;
            const isPro = plan.id === 'pro';
            const isPlus = plan.id === 'plus';
            const isUpgrade =
              (currentPlan === 'free' && (isPlus || isPro)) ||
              (currentPlan === 'plus' && isPro);

            return (
              <div
                key={plan.id}
                className={`relative flex flex-col rounded-2xl border p-3.5 transition-transform duration-150 sm:rounded-3xl sm:p-5 ${
                  isPro
                    ? 'border-[#3B82F6]/45 bg-gradient-to-b from-white via-[#F5F9FF] to-[#EEF2FF] shadow-[0_14px_36px_rgba(37,99,235,0.14)] dark:border-indigo-400/40 dark:from-[#0C1732] dark:via-[#0B142B] dark:to-[#111234]'
                    : isPlus
                    ? 'border-[#2563EB]/25 bg-white/95 dark:border-sky-400/25 dark:bg-[#0B1325]'
                    : 'border-[#0B1B3B]/10 bg-white/85 dark:border-white/[0.08] dark:bg-[#091120]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-[15px] font-bold text-[#0B1B3B] sm:text-base dark:text-white">
                    Aetheris {plan.name}
                  </h2>
                  {isPro && (
                    <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-300">
                      Best Value
                    </span>
                  )}
                  {isPlus && !isPro && (
                    <span className="text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">
                      Popular
                    </span>
                  )}
                </div>

                <p className="mt-0.5 text-[11.5px] leading-snug text-[#4A5D80] dark:text-slate-400">
                  {plan.tagline}
                </p>

                <div className="mt-2.5 flex items-baseline gap-1 sm:mt-3.5">
                  <span className="font-display text-2xl font-extrabold tracking-tight tabular-nums text-[#0B1B3B] sm:text-3xl dark:text-white">
                    ₹{plan.priceInr}
                  </span>
                  <span className="text-[11px] font-medium text-[#647899] dark:text-slate-400">
                    {plan.billingCycle === 'month' ? '/ month' : 'forever'}
                  </span>
                </div>

                <div className="mt-3 rounded-xl border border-[#0B1B3B]/8 bg-[#F4F8FF]/85 p-2.5 dark:border-white/[0.06] dark:bg-white/[0.03]">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#647899] dark:text-slate-400">
                    {plan.id === 'free' ? 'Included Free' : `Unlocks ${plan.name} Models`}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {plan.models.map((m) => (
                      <span
                        key={m.modelId}
                        className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold ${
                          isPro
                            ? 'bg-indigo-500/15 text-indigo-800 dark:bg-indigo-500/25 dark:text-indigo-200'
                            : isPlus
                            ? 'bg-sky-500/15 text-sky-800 dark:bg-sky-500/25 dark:text-sky-200'
                            : 'bg-white text-[#314466] border border-[#0B1B3B]/8 dark:bg-white/[0.07] dark:text-slate-200 dark:border-white/10'
                        }`}
                      >
                        {plan.id !== 'free' && <Sparkles className="h-2.5 w-2.5" />}
                        {m.displayName}
                      </span>
                    ))}
                  </div>
                </div>

                <ul className="mt-3 flex-1 space-y-1.5 text-[11.5px] text-[#314466] dark:text-slate-300">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-1.5">
                      <Check
                        className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                          isPro ? 'text-indigo-500 dark:text-indigo-300' : 'text-[#1D4ED8] dark:text-sky-400'
                        }`}
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-4">
                  {plan.id === 'free' ? (
                    <button
                      type="button"
                      disabled
                      className="min-h-[42px] w-full rounded-xl border border-[#0B1B3B]/10 bg-[#F3F7FD] text-xs font-semibold text-[#647899] dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-400"
                    >
                      {isCurrent ? 'Current Plan' : 'Included Free'}
                    </button>
                  ) : isCurrent ? (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onStartChatWithModel(isPro ? 'gemini-4-neon' : 'gemini-helium')
                        }
                        className="min-h-[42px] w-full rounded-xl bg-emerald-600 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 active:scale-[0.99]"
                      >
                        Active — Open Chat
                      </button>
                      <button
                        type="button"
                        disabled={cancelling}
                        onClick={() => void handleCancelSubscription()}
                        className="min-h-[36px] w-full rounded-xl border border-red-200 text-[11px] font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/50 dark:text-red-300 dark:hover:bg-red-950/40"
                      >
                        {cancelling ? 'Cancelling...' : 'Cancel Subscription'}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => void beginCheckout(plan.id as 'plus' | 'pro')}
                        disabled={creatingOrder && checkoutPlan === plan.id}
                        className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl text-xs font-semibold text-white transition-transform active:scale-[0.985] disabled:opacity-60 ${
                          isPro
                            ? 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] shadow-[0_10px_24px_rgba(79,70,229,0.3)] hover:brightness-110'
                            : 'bg-gradient-to-r from-[#0284C7] to-[#2563EB] shadow-[0_8px_20px_rgba(2,132,199,0.25)] hover:brightness-110'
                        }`}
                      >
                        {creatingOrder && checkoutPlan === plan.id ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            {gatewayMode === 'juspay' ? 'Opening Juspay...' : 'Starting UPI...'}
                          </>
                        ) : (
                          <>
                            {gatewayMode === 'juspay'
                              ? isUpgrade
                                ? `Pay ₹${plan.priceInr} with Juspay`
                                : `Switch to ${plan.name} (₹${plan.priceInr})`
                              : isUpgrade
                              ? `Pay ₹${plan.priceInr} via UPI`
                              : `Switch to ${plan.name} (₹${plan.priceInr})`}
                            <ArrowRight className="h-3.5 w-3.5" />
                          </>
                        )}
                      </button>
                      {gatewayMode !== 'juspay' && (
                        <button
                          type="button"
                          onClick={() => setJuspayDemoPlan(plan.id as 'plus' | 'pro')}
                          className="min-h-[34px] w-full rounded-xl border border-[#2563EB]/20 bg-[#F4F8FE] text-[11px] font-semibold text-[#1D4ED8] transition-colors hover:bg-[#EAF1FC] dark:border-sky-400/20 dark:bg-sky-500/10 dark:text-sky-300 dark:hover:bg-sky-500/20"
                        >
                          Juspay Demo Preview
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Billing History & Receipts */}
        {isAuthenticated && (
          <section className="overflow-hidden rounded-2xl border border-[#0B1B3B]/10 bg-white/90 dark:border-white/[0.08] dark:bg-[#0B1325]">
            <div className="flex items-center justify-between border-b border-[#0B1B3B]/8 px-4 py-3 sm:px-5 dark:border-white/[0.08]">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-[#1D4ED8] dark:text-sky-400" />
                <h2 className="font-display text-sm font-bold text-[#0B1B3B] dark:text-white">
                  Payment History &amp; Verification Status
                </h2>
              </div>
              <button
                type="button"
                onClick={() => void loadPlansAndBilling()}
                disabled={loadingBilling}
                aria-label="Refresh billing history"
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[#4A5D80] hover:bg-[#EDF3FB] dark:text-slate-300 dark:hover:bg-white/10"
              >
                <RefreshCw className={`h-3 w-3 ${loadingBilling ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>

            {orders.length === 0 ? (
              <p className="px-4 py-5 text-xs text-[#647899] sm:px-5 dark:text-slate-400">
                No payment orders yet. Choose Plus (₹150) or Pro (₹450) above to pay via UPI ID or QR code.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F6F9FD] text-[#4A5D80] dark:bg-white/[0.03] dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold sm:px-5">Order / Receipt</th>
                      <th className="px-3 py-2.5 font-semibold">Plan</th>
                      <th className="px-3 py-2.5 font-semibold">UTR / Method</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Amount</th>
                      <th className="px-3 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold text-right sm:px-5">Action / Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#0B1B3B]/8 dark:divide-white/[0.06]">
                    {orders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-[#F8FBFF] dark:hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 font-mono text-[11px] text-[#0B1B3B] sm:px-5 dark:text-slate-200">
                          <div>{ord.receiptNumber || ord.orderCode}</div>
                          {ord.receiptNumber && (
                            <div className="text-[10px] text-[#7B8EAD]">{ord.orderCode}</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-semibold capitalize whitespace-nowrap text-[#0B1B3B] dark:text-white">
                          {ord.plan}
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-[#4A5D80] dark:text-slate-300">
                          <div className="font-mono tabular-nums">
                            {ord.utrNumber ? `UTR ${ord.utrNumber}` : ord.paymentReference || 'UPI'}
                          </div>
                          {ord.status === 'rejected' && ord.reviewNotes && (
                            <div className="mt-0.5 max-w-[220px] text-[10.5px] text-red-600 dark:text-red-300">
                              {ord.reviewNotes}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#0B1B3B] dark:text-white">
                          ₹{ord.amountInr}
                        </td>
                        <td className="px-3 py-2.5">{renderStatusLabel(ord.status)}</td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap text-[11px] text-[#647899] sm:px-5 dark:text-slate-400">
                          {ord.status === 'rejected' ? (
                            <button
                              type="button"
                              onClick={() => beginResubmit(ord)}
                              className="inline-flex h-8 items-center rounded-lg bg-[#2563EB]/10 px-2.5 text-[11px] font-semibold text-[#1D4ED8] hover:bg-[#2563EB]/20 dark:bg-sky-500/20 dark:text-sky-200"
                            >
                              Resubmit
                            </button>
                          ) : (
                            formatRelativeDate(ord.paidAt || ord.submittedAt || ord.createdAt)
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>

      {/* Compact Two-Column UPI Checkout Modal / iOS Bottom Sheet */}
      <AnimatePresence>
        {checkoutPlan && (orderSession || creatingOrder || checkoutError) && (
          <motion.div
            key="upi-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-40 flex items-end justify-center bg-[#030712]/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="UPI Payment Checkout"
          >
            <motion.div
              key="upi-sheet"
              initial={{ opacity: 0, y: 24, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 18, scale: 0.985 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="max-h-[94dvh] w-full max-w-3xl overflow-y-auto overscroll-contain rounded-t-3xl border border-[#2563EB]/25 bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:p-6 dark:border-white/12 dark:bg-[#0A1224]"
            >
              <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-[#0B1B3B]/15 sm:hidden dark:bg-white/20" />
              <div className="flex items-start justify-between gap-3 border-b border-[#0B1B3B]/8 pb-3 dark:border-white/10">
                <div>
                  <div className="flex items-center gap-1.5">
                    <Lock className="h-4 w-4 text-emerald-500" />
                    <h2 className="font-display text-base font-bold text-[#0B1B3B] sm:text-lg dark:text-white">
                      UPI Checkout — Aetheris {checkoutPlan === 'pro' ? 'Pro' : 'Plus'}
                    </h2>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#4A5D80] dark:text-slate-400">
                    {orderSession ? (
                      <>
                        Order <span className="font-mono font-semibold text-[#0B1B3B] dark:text-slate-200">{orderSession.orderCode}</span> · {userEmail || 'Account'} · ₹{orderSession.amountInr}/mo
                      </>
                    ) : (
                      'Creating secure server order...'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close checkout"
                  onClick={() => {
                    setCheckoutPlan(null);
                    setOrderSession(null);
                    resetProofForm();
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#0B1B3B]/10 text-[#4A5D80] hover:bg-[#EDF3FB] dark:border-white/12 dark:text-slate-300 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {creatingOrder ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#4A5D80] dark:text-slate-300">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Preparing your UPI QR &amp; order...
                </div>
              ) : orderSession ? (
                <form onSubmit={handleSubmitUpiProof} className="mt-4 grid gap-4 md:grid-cols-2 md:gap-5">
                  {/* Column 1: Owner UPI ID, Dynamic QR & Deep-Link */}
                  <div className="space-y-3 rounded-2xl border border-[#0B1B3B]/8 bg-[#F4F8FF] p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#1D4ED8] dark:text-sky-300">
                        1. Pay ₹{orderSession.amountInr} via UPI
                      </span>
                      <span className="font-mono text-sm font-extrabold tabular-nums text-[#0B1B3B] dark:text-white">
                        ₹{orderSession.amountInr}.00
                      </span>
                    </div>

                    {upiConfig.configured ? (
                      <>
                        {/* Crisp white QR quiet zone for reliable scanning in light & dark modes */}
                        <div className="mx-auto flex w-fit flex-col items-center rounded-2xl border border-[#0B1B3B]/10 bg-white p-2.5 shadow-sm">
                          {displayQrSrc ? (
                            <img
                              src={displayQrSrc}
                              alt={`UPI QR code to pay ₹${orderSession.amountInr} to ${upiConfig.payeeName}`}
                              className="h-40 w-40 object-contain sm:h-44 sm:w-44"
                            />
                          ) : (
                            <div className="flex h-40 w-40 items-center justify-center text-xs text-slate-500">
                              Generating QR...
                            </div>
                          )}
                          <span className="mt-1 text-[10px] font-semibold text-slate-700">
                            {upiConfig.payeeName || 'Aetheris AI'}
                          </span>
                        </div>

                        {upiConfig.upiId && (
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#0B1B3B]/10 bg-white px-3 py-2 dark:border-white/12 dark:bg-[#060C18]">
                            <div className="min-w-0">
                              <div className="text-[9.5px] font-semibold uppercase tracking-wider text-[#647899] dark:text-slate-400">
                                Owner UPI ID
                              </div>
                              <div className="truncate font-mono text-xs font-bold text-[#0B1B3B] dark:text-white">
                                {upiConfig.upiId}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopyText(upiConfig.upiId, 'UPI ID')}
                              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#2563EB]/10 px-2.5 text-[11px] font-semibold text-[#1D4ED8] hover:bg-[#2563EB]/20 dark:bg-sky-500/20 dark:text-sky-200"
                            >
                              {copiedUpi ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                              {copiedUpi ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                        )}

                        {upiDeepLink && (
                          <a
                            href={upiDeepLink}
                            className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#0B1B3B] px-3 text-xs font-semibold text-white transition-transform active:scale-[0.98] dark:bg-white dark:text-[#050914]"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Open GPay / PhonePe / Paytm
                          </a>
                        )}

                        {upiConfig.instructions && (
                          <p className="text-[11px] leading-snug text-[#4A5D80] dark:text-slate-400">
                            {upiConfig.instructions}
                          </p>
                        )}
                      </>
                    ) : (
                      <div className="rounded-xl border border-amber-300/60 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/35 dark:text-amber-200">
                        <strong>Owner UPI ID not configured yet.</strong> Open{' '}
                        <strong>Admin Dashboard → UPI Payments</strong> to save your UPI ID or merchant QR code. Once saved, customers will see your live QR here automatically.
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setScannerOpen(true)}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#2563EB]/25 bg-white text-[11.5px] font-semibold text-[#1D4ED8] hover:bg-[#EAF1FC] dark:border-sky-400/30 dark:bg-white/[0.06] dark:text-sky-200 dark:hover:bg-white/[0.1]"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      Scan QR / Upload QR Image
                    </button>
                  </div>

                  {/* Column 2: 12-Digit UTR & Payment Screenshot Proof */}
                  <div className="flex flex-col justify-between gap-3">
                    <div className="space-y-3">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#1D4ED8] dark:text-sky-300">
                        2. Submit Verification Proof
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label htmlFor="upi-utr-input" className="text-xs font-semibold text-[#0B1B3B] dark:text-slate-200">
                            12-Digit UTR / Ref ID <span className="text-red-500">*</span>
                          </label>
                          <span className="font-mono text-[10.5px] tabular-nums text-[#647899] dark:text-slate-400">
                            {utrNumber.length}/12
                          </span>
                        </div>
                        <input
                          id="upi-utr-input"
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]{12}"
                          maxLength={12}
                          required
                          value={utrNumber}
                          onChange={(e) => setUtrNumber(e.target.value.replace(/\D/g, '').slice(0, 12))}
                          placeholder="e.g. 436512894512"
                          className="h-11 w-full rounded-xl border border-[#0B1B3B]/15 bg-white px-3.5 font-mono text-[16px] tracking-wider text-[#0B1B3B] placeholder-[#7B8EAD] focus:border-[#2563EB] focus:outline-none sm:text-sm dark:border-white/15 dark:bg-[#060C18] dark:text-white"
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="payer-upi-input" className="text-xs font-semibold text-[#0B1B3B] dark:text-slate-200">
                          Your UPI ID (optional)
                        </label>
                        <input
                          id="payer-upi-input"
                          type="text"
                          value={payerUpiId}
                          onChange={(e) => setPayerUpiId(e.target.value)}
                          placeholder="yourname@okaxis"
                          autoComplete="off"
                          className="h-11 w-full rounded-xl border border-[#0B1B3B]/15 bg-white px-3.5 text-[16px] text-[#0B1B3B] placeholder-[#7B8EAD] focus:border-[#2563EB] focus:outline-none sm:text-sm dark:border-white/15 dark:bg-[#060C18] dark:text-white"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-[#0B1B3B] dark:text-slate-200">
                          Payment Screenshot <span className="text-red-500">*</span>
                        </label>
                        <input
                          ref={proofInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => void handleProofSelected(e)}
                        />
                        {proofImageData ? (
                          <div className="flex items-center gap-3 rounded-xl border border-emerald-400/40 bg-emerald-50/70 p-2 dark:border-emerald-500/30 dark:bg-emerald-950/30">
                            <img
                              src={proofImageData}
                              alt="Uploaded payment proof preview"
                              className="h-14 w-14 rounded-lg object-cover border border-black/10"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-semibold text-emerald-950 dark:text-emerald-100">
                                {proofFileName || 'Screenshot attached'}
                              </div>
                              <div className="text-[10.5px] text-emerald-800 dark:text-emerald-300">
                                Ready for Admin verification
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setProofImageData('');
                                setProofFileName('');
                              }}
                              aria-label="Remove screenshot"
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-emerald-900 hover:bg-emerald-200/60 dark:text-emerald-200 dark:hover:bg-white/10"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={compressingProof}
                            onClick={() => proofInputRef.current?.click()}
                            className="flex min-h-[76px] w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#2563EB]/35 bg-[#F7FAFE] px-3 py-3 text-center transition-colors hover:bg-[#EAF1FC] dark:border-sky-400/30 dark:bg-white/[0.03] dark:hover:bg-white/[0.06]"
                          >
                            {compressingProof ? (
                              <Loader2 className="h-5 w-5 animate-spin text-[#1D4ED8] dark:text-sky-300" />
                            ) : (
                              <Upload className="h-5 w-5 text-[#1D4ED8] dark:text-sky-300" />
                            )}
                            <span className="text-xs font-semibold text-[#0B1B3B] dark:text-slate-100">
                              {compressingProof ? 'Compressing...' : 'Tap to upload payment screenshot'}
                            </span>
                            <span className="text-[10.5px] text-[#647899] dark:text-slate-400">
                              PNG, JPG, or WebP · Make sure UTR is visible
                            </span>
                          </button>
                        )}
                      </div>

                      {checkoutError && (
                        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                          {checkoutError}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 pt-1">
                      <button
                        type="submit"
                        disabled={submittingProof}
                        className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#4F46E5] px-4 text-xs font-bold text-white shadow-[0_10px_24px_rgba(37,99,235,0.3)] transition-transform hover:brightness-110 active:scale-[0.985] disabled:opacity-60"
                      >
                        {submittingProof ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Submitting Proof...
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="h-4 w-4" />
                            Submit for Verification
                          </>
                        )}
                      </button>
                      <p className="text-center text-[10.5px] text-[#647899] dark:text-slate-400">
                        Access unlocks immediately once verified in the Admin Dashboard.
                      </p>
                    </div>
                  </div>
                </form>
              ) : (
                checkoutError && (
                  <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                    {checkoutError}
                  </div>
                )
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <QrScannerModal
        open={scannerOpen}
        title="Scan UPI QR Code"
        subtitle="Scan any UPI QR with your camera or upload an image to auto-fill the UPI ID."
        onClose={() => setScannerOpen(false)}
        onDetected={handleQrDetected}
      />

      <JuspayDemoModal
        open={juspayDemoPlan !== null}
        initialPlan={juspayDemoPlan || 'plus'}
        onClose={() => setJuspayDemoPlan(null)}
      />
    </div>
  );
};
