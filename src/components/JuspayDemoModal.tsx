import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Lock,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';

interface JuspayDemoModalProps {
  open: boolean;
  initialPlan?: 'plus' | 'pro';
  onClose: () => void;
}

type PaymentMethodTab = 'upi' | 'card' | 'netbanking' | 'wallet';
type DemoOutcome = 'idle' | 'success' | 'pending' | 'failed';

export const JuspayDemoModal: React.FC<JuspayDemoModalProps> = ({
  open,
  initialPlan = 'plus',
  onClose,
}) => {
  const [selectedPlan, setSelectedPlan] = useState<'plus' | 'pro'>(initialPlan);
  const [methodTab, setMethodTab] = useState<PaymentMethodTab>('upi');
  const [selectedUpiApp, setSelectedUpiApp] = useState('Google Pay');
  const [selectedBank, setSelectedBank] = useState('HDFC Bank');
  const [selectedWallet, setSelectedWallet] = useState('Amazon Pay');
  const [demoOutcome, setDemoOutcome] = useState<DemoOutcome>('idle');

  const amountInr = selectedPlan === 'pro' ? 450 : 150;
  const planName = selectedPlan === 'pro' ? 'Aetheris Pro' : 'Aetheris Plus';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            role="dialog"
            aria-label="Juspay HyperCheckout Demo Preview"
            className="relative max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-[#0B1B3B]/15 bg-white shadow-2xl dark:border-white/15 dark:bg-[#091224]"
          >
            {/* Clear Non-Billing Demo Notice */}
            <div className="flex items-start justify-between gap-3 border-b border-amber-300/60 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 sm:px-5 dark:border-amber-500/30 dark:bg-amber-950/50 dark:text-amber-100">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                <div>
                  <span className="font-bold">Demo Preview Only — </span>
                  No payment is processed and your subscription is NOT unlocked. Add your{' '}
                  <span className="font-mono font-semibold">JUSPAY_API_KEY</span> &amp;{' '}
                  <span className="font-mono font-semibold">JUSPAY_MERCHANT_ID</span> in Secrets when ready to go live.
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Juspay demo preview"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Juspay Branded Checkout Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-[#0B1B3B] via-[#132B5C] to-[#1D4ED8] px-5 py-4 text-white">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 font-display text-base font-extrabold tracking-tight">
                  JP
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-display text-sm font-bold">Juspay HyperCheckout · Preview</span>
                    <span className="rounded-full bg-sky-400/25 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-100">
                      Sandbox UI
                    </span>
                  </div>
                  <div className="text-[11.5px] text-sky-100/85">
                    Merchant: Aetheris AI · Order JP-DEMO-{selectedPlan.toUpperCase()}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10.5px] uppercase tracking-wider text-sky-200">Payable Amount</div>
                <div className="font-display text-2xl font-extrabold tabular-nums">₹{amountInr}.00</div>
              </div>
            </div>

            <div className="space-y-4 p-5">
              {/* Plan Switcher inside Demo */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#0B1B3B]/10 bg-[#F4F8FE] p-2.5 dark:border-white/10 dark:bg-white/[0.04]">
                <div className="text-xs font-semibold text-[#0B1B3B] dark:text-slate-200">
                  Previewing Plan: <span className="text-[#1D4ED8] dark:text-sky-300">{planName}</span>
                </div>
                <div className="inline-flex gap-1 rounded-xl bg-white p-1 shadow-xs dark:bg-[#0B1325]">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPlan('plus');
                      setDemoOutcome('idle');
                    }}
                    className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                      selectedPlan === 'plus'
                        ? 'bg-[#2563EB] text-white'
                        : 'text-[#4A5D80] hover:bg-[#EAF1FC] dark:text-slate-300 dark:hover:bg-white/10'
                    }`}
                  >
                    Plus ₹150
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPlan('pro');
                      setDemoOutcome('idle');
                    }}
                    className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                      selectedPlan === 'pro'
                        ? 'bg-[#4F46E5] text-white'
                        : 'text-[#4A5D80] hover:bg-[#EAF1FC] dark:text-slate-300 dark:hover:bg-white/10'
                    }`}
                  >
                    Pro ₹450
                  </button>
                </div>
              </div>

              {demoOutcome === 'idle' ? (
                <>
                  {/* Method Tabs */}
                  <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-[#0B1B3B]/10 bg-[#F8FAFE] p-1 dark:border-white/10 dark:bg-white/[0.03]">
                    {(
                      [
                        { id: 'upi', label: 'UPI / QR', icon: <Smartphone className="h-3.5 w-3.5" /> },
                        { id: 'card', label: 'Cards', icon: <CreditCard className="h-3.5 w-3.5" /> },
                        { id: 'netbanking', label: 'NetBanking', icon: <Building2 className="h-3.5 w-3.5" /> },
                        { id: 'wallet', label: 'Wallets', icon: <Wallet className="h-3.5 w-3.5" /> },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setMethodTab(t.id)}
                        className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-colors ${
                          methodTab === t.id
                            ? 'bg-white text-[#1D4ED8] shadow-xs dark:bg-[#14223F] dark:text-sky-300'
                            : 'text-[#4A5D80] hover:text-[#0B1B3B] dark:text-slate-400 dark:hover:text-white'
                        }`}
                      >
                        {t.icon}
                        <span className="hidden sm:inline">{t.label}</span>
                      </button>
                    ))}
                  </div>

                  {/* Interactive Method Pane */}
                  <div className="rounded-2xl border border-[#0B1B3B]/10 bg-white p-4 dark:border-white/10 dark:bg-[#0C1730]">
                    {methodTab === 'upi' && (
                      <div className="space-y-3">
                        <div className="text-xs font-semibold text-[#0B1B3B] dark:text-white">
                          Instant UPI Apps (Juspay Smart Routing)
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          {['Google Pay', 'PhonePe', 'Paytm', 'BHIM UPI'].map((app) => (
                            <button
                              key={app}
                              type="button"
                              onClick={() => setSelectedUpiApp(app)}
                              className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                                selectedUpiApp === app
                                  ? 'border-[#2563EB] bg-[#EAF1FC] text-[#1D4ED8] dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
                                  : 'border-[#0B1B3B]/10 text-[#314466] hover:bg-[#F8FAFE] dark:border-white/10 dark:text-slate-300'
                              }`}
                            >
                              {app}
                            </button>
                          ))}
                        </div>
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                          <input
                            type="text"
                            readOnly
                            value="demo.user@okaxis"
                            aria-label="Simulated UPI ID"
                            className="h-10 flex-1 rounded-xl border border-[#0B1B3B]/15 bg-[#F8FAFE] px-3 font-mono text-xs text-[#0B1B3B] dark:border-white/15 dark:bg-[#060C18] dark:text-slate-200"
                          />
                          <span className="text-[11px] text-[#647899] dark:text-slate-400">
                            Selected: <strong className="text-[#0B1B3B] dark:text-white">{selectedUpiApp}</strong>
                          </span>
                        </div>
                      </div>
                    )}

                    {methodTab === 'card' && (
                      <div className="space-y-3">
                        <div className="text-xs font-semibold text-[#0B1B3B] dark:text-white">
                          Credit / Debit Card (PCI-DSS Tokenized Preview)
                        </div>
                        <div className="grid gap-2.5 sm:grid-cols-3">
                          <input
                            type="text"
                            readOnly
                            value="4111 •••• •••• 1111"
                            aria-label="Simulated card number"
                            className="h-10 rounded-xl border border-[#0B1B3B]/15 bg-[#F8FAFE] px-3 font-mono text-xs sm:col-span-2 dark:border-white/15 dark:bg-[#060C18] dark:text-slate-200"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              readOnly
                              value="12/29"
                              aria-label="Simulated expiry"
                              className="h-10 rounded-xl border border-[#0B1B3B]/15 bg-[#F8FAFE] px-2.5 font-mono text-xs dark:border-white/15 dark:bg-[#060C18] dark:text-slate-200"
                            />
                            <input
                              type="text"
                              readOnly
                              value="•••"
                              aria-label="Simulated CVV"
                              className="h-10 rounded-xl border border-[#0B1B3B]/15 bg-[#F8FAFE] px-2.5 font-mono text-xs dark:border-white/15 dark:bg-[#060C18] dark:text-slate-200"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {methodTab === 'netbanking' && (
                      <div className="space-y-2.5">
                        <div className="text-xs font-semibold text-[#0B1B3B] dark:text-white">
                          Select Bank (Demo)
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          {['HDFC Bank', 'State Bank (SBI)', 'ICICI Bank', 'Axis Bank'].map((bank) => (
                            <button
                              key={bank}
                              type="button"
                              onClick={() => setSelectedBank(bank)}
                              className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                                selectedBank === bank
                                  ? 'border-[#2563EB] bg-[#EAF1FC] text-[#1D4ED8] dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
                                  : 'border-[#0B1B3B]/10 text-[#314466] hover:bg-[#F8FAFE] dark:border-white/10 dark:text-slate-300'
                              }`}
                            >
                              {bank}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {methodTab === 'wallet' && (
                      <div className="space-y-2.5">
                        <div className="text-xs font-semibold text-[#0B1B3B] dark:text-white">
                          Digital Wallets (Demo)
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {['Amazon Pay', 'Mobikwik', 'Freecharge'].map((wallet) => (
                            <button
                              key={wallet}
                              type="button"
                              onClick={() => setSelectedWallet(wallet)}
                              className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                                selectedWallet === wallet
                                  ? 'border-[#2563EB] bg-[#EAF1FC] text-[#1D4ED8] dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
                                  : 'border-[#0B1B3B]/10 text-[#314466] hover:bg-[#F8FAFE] dark:border-white/10 dark:text-slate-300'
                              }`}
                            >
                              {wallet}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Interactive Outcome Simulator */}
                  <div className="space-y-2 rounded-2xl border border-[#2563EB]/20 bg-[#F4F8FE] p-3.5 dark:border-sky-400/20 dark:bg-[#0B1730]">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#1D4ED8] dark:text-sky-300">
                      Test Callback Outcome (Simulated)
                    </div>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <button
                        type="button"
                        onClick={() => setDemoOutcome('success')}
                        className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Simulate Success
                      </button>
                      <button
                        type="button"
                        onClick={() => setDemoOutcome('pending')}
                        className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 text-xs font-bold text-[#050914] hover:bg-amber-400"
                      >
                        <Clock className="h-3.5 w-3.5" />
                        Simulate Pending
                      </button>
                      <button
                        type="button"
                        onClick={() => setDemoOutcome('failed')}
                        className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-700"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Simulate Failed
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="space-y-3 rounded-2xl border border-[#0B1B3B]/10 bg-[#F8FAFE] p-5 text-center dark:border-white/10 dark:bg-[#0C1730]">
                  {demoOutcome === 'success' && (
                    <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
                  )}
                  {demoOutcome === 'pending' && (
                    <Clock className="mx-auto h-10 w-10 text-amber-500" />
                  )}
                  {demoOutcome === 'failed' && (
                    <XCircle className="mx-auto h-10 w-10 text-rose-500" />
                  )}
                  <h3 className="font-display text-base font-bold text-[#0B1B3B] dark:text-white">
                    {demoOutcome === 'success'
                      ? `Simulated CHARGED Callback — ₹${amountInr}.00`
                      : demoOutcome === 'pending'
                      ? 'Simulated PENDING_VBV / Bank Confirmation'
                      : 'Simulated AUTHORIZATION_FAILED Callback'}
                  </h3>
                  <p className="mx-auto max-w-md text-xs text-[#4A5D80] dark:text-slate-300">
                    {demoOutcome === 'success'
                      ? `In live Juspay mode, /api/billing/juspay/verify verifies HMAC-SHA256 signature and unlocks ${planName} immediately.`
                      : demoOutcome === 'pending'
                      ? 'Juspay webhook /api/billing/juspay/webhook polls status and unlocks once settled.'
                      : 'No charge recorded. User can retry instantly with UPI, Card, or NetBanking.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setDemoOutcome('idle')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset Demo Preview
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between text-[11px] text-[#647899] dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Lock className="h-3 w-3" />
                  HMAC-SHA256 Response Verification Ready
                </span>
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="h-3 w-3 text-emerald-500" />
                  Powered by Juspay Architecture
                </span>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
