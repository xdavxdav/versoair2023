import { useLocalizedContent } from "@/hooks/use-localized-content";
import TranslationAttribution from "@/components/TranslationAttribution";
import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Mail,
  Lock,
  User as UserIcon,
  Eye,
  EyeOff,
  Loader2,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { useScrollLock } from "@/hooks/use-scroll-lock";
import {
  isValidEmail,
  checkPasswordLength,
  checkPasswordUpper,
  checkPasswordNumber,
  passwordStrengthLevel,
  validateRegistrationForm,
} from "@/lib/auth-validation";
import { PasswordStrengthMeter } from "@/components/PasswordStrengthMeter";
import VerificationPendingNotice from "@/components/VerificationPendingNotice";

interface VerificationPendingState {
  email: string;
  emailSent?: boolean | null;
  message?: string;
}

const SSO_PROVIDERS = [
  { id: "google", label: "Google", className: "bg-white text-slate-900 hover:bg-slate-100" },
  { id: "microsoft", label: "Microsoft", className: "bg-[#2f2f2f] text-white hover:bg-[#1f1f1f]" },
  { id: "linkedin", label: "LinkedIn", className: "bg-[#0077b5] text-white hover:bg-[#006097]" },
] as const;

function BlogSsoButtons() {
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [enabled, setEnabled] = useState<string[] | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    fetch("/auth/oauth/providers")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("providers"))))
      .then((data) => {
        if (!cancelled) setEnabled(Array.isArray(data.providers) ? data.providers : []);
      })
      .catch(() => {
        if (!cancelled) setEnabled(["google", "microsoft", "linkedin"]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSso = (provider: string) => {
    setLoading(provider);
    setError("");
    const redirect = encodeURIComponent(
      window.location.pathname + window.location.search,
    );
    window.location.href = `/auth/oauth/${provider}?redirect=${redirect}`;
  };

  const visible = SSO_PROVIDERS.filter((p) => enabled?.includes(p.id));
  if (visible.length === 0) return null;

  return (
    <div>
      {error && (
        <p className="text-red-400 text-xs text-center mb-2">{error}</p>
      )}
      <div className="grid grid-cols-1 gap-2">
        {visible.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => handleSso(p.id)}
            disabled={!!loading}
            className={`flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg border border-white/10 text-sm font-handstyle font-medium shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed ${p.className}`}
          >
            {loading === p.id && <Loader2 className="w-5 h-5 animate-spin" />}
            Continue with {p.label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthenticate: (
    identifier: string,
    password: string,
    isSignUp: boolean,
    rememberMe?: boolean,
  ) => void;
  isLoading?: boolean;
  error?: string; // External error from parent (e.g., server response)
  showProfessionalSSO?: boolean;
  verificationPending?: VerificationPendingState | null;
}

export default function AuthModal({
  isOpen,
  onClose,
  onAuthenticate,
  isLoading = false,
  error: externalError,
  showProfessionalSSO = false,
  verificationPending = null,
}: AuthModalProps) {
  const localize = useLocalizedContent();
  useScrollLock(isOpen);
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState("");

  // Combine internal validation errors with external server errors
  const displayError = error || externalError;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    // Validation
    if (!email || !password) {
      setError("Please fill in all fields");
      return;
    }

    if (mode === "signup") {
      if (!fullName) {
        setError("Please enter your full name");
        return;
      }
      const validation = validateRegistrationForm({
        email,
        password,
        confirmPassword,
      });
      if (!validation.valid) {
        setError(validation.error);
        return;
      }
    }

    onAuthenticate(email, password, mode === "signup", rememberMe);
  };

  const handleClose = () => {
    setEmail("");
    setPassword("");
    setConfirmPassword("");
    setFullName("");
    setError("");
    onClose();
  };

  return localize((
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={handleClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[70]"
          />

          {/* Modal — scrollable wrapper */}
          <div
            translate="no"
            className="notranslate fixed inset-0 z-[70] overflow-y-auto overscroll-contain touch-pan-y flex items-start justify-center p-3 sm:p-4 pointer-events-none [-webkit-overflow-scrolling:touch]"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md pointer-events-auto my-[max(0.75rem,env(safe-area-inset-top))] mb-[max(0.75rem,env(safe-area-inset-bottom))]"
            >
              <div className="bg-slate-950 border border-white/10 rounded-2xl shadow-2xl overflow-hidden max-h-[calc(100dvh-1.5rem)] flex flex-col">
                {/* Header */}
                <div className="flex items-center justify-between p-6 border-b border-white/10">
                  <h2 className="text-2xl font-bold text-white">
                    {mode === "login" ? "Welcome Back" : "Join Us"}
                  </h2>
                  <motion.button
                    whileHover={{ scale: 1.1 }}
                    whileTap={{ scale: 0.9 }}
                    onClick={handleClose}
                    className="p-1 text-slate-400 hover:text-white transition-colors"
                  >
                    <X className="w-6 h-6" />
                  </motion.button>
                </div>

                {/* Content */}
                {verificationPending ? (
                  <div className="p-4 sm:p-6">
                    <VerificationPendingNotice
                      email={verificationPending.email}
                      emailSent={verificationPending.emailSent}
                      message={verificationPending.message}
                    />
                  </div>
                ) : (
                <form
                  onSubmit={handleSubmit}
                  className="p-4 sm:p-6 space-y-4 overflow-y-auto overscroll-contain touch-pan-y [-webkit-overflow-scrolling:touch]"
                >
                  {/* Tab Switcher */}
                  <div className="flex gap-2 mb-6 p-1 bg-white/5 rounded-lg">
                    {(["login", "signup"] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => {
                          setMode(tab);
                          setError("");
                        }}
                        className={`flex-1 py-2 rounded font-medium transition-all ${
                          mode === tab
                            ? "bg-cyan-700 text-white"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        {tab === "login" ? "Login" : "Sign Up"}
                      </button>
                    ))}
                  </div>

                  {/* Full Name (Sign Up Only) */}
                  {mode === "signup" && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                    >
                      <label className="block text-sm text-slate-300 mb-2 font-handstyle">
                        Full Name
                      </label>
                      <div className="relative">
                        <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500" />
                        <input
                          type="text"
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Enter your full name"
                          className="w-full bg-white/5 border border-white/10 rounded-lg pl-10 pr-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500/50 transition-colors font-handstyle"
                        />
                      </div>
                    </motion.div>
                  )}

                  {/* Email */}
                  <div>
                    <label className="block text-sm text-slate-300 mb-2 font-handstyle">
                      Email Address or Staff Username
                    </label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500" />
                      <input
                        type={mode === "signup" ? "email" : "text"}
                        inputMode={mode === "signup" ? "email" : "text"}
                        autoCapitalize="none"
                        autoCorrect="off"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="Email or username"
                        className="w-full bg-white/5 border border-white/10 rounded-lg pl-10 pr-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500/50 transition-colors font-handstyle"
                      />
                    </div>
                  </div>

                  {/* Password */}
                  <div>
                    <label className="block text-sm text-slate-300 mb-2 font-handstyle">
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500" />
                      <input
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full bg-white/5 border border-white/10 rounded-lg pl-10 pr-10 py-3 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500/50 transition-colors font-handstyle"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors"
                      >
                        {showPassword ? (
                          <EyeOff className="w-5 h-5" />
                        ) : (
                          <Eye className="w-5 h-5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Remember me + forgot password (login only) */}
                  {mode === "login" && (
                    <div className="flex items-center justify-between gap-3">
                      <label className="flex items-center gap-2 text-sm text-slate-300 font-handstyle cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="rounded border-white/20 bg-white/5 accent-cyan-600"
                        />
                        Remember me
                      </label>
                      <a
                        href="/auth/forgot-password"
                        className="text-sm text-cyan-400 hover:underline font-handstyle"
                      >
                        Forgot password?
                      </a>
                    </div>
                  )}

                  {/* Password strength (signup only) */}
                  {mode === "signup" && (
                    <PasswordStrengthMeter password={password} variant="dark" />
                  )}

                  {/* Confirm Password (Sign Up Only) */}
                  {mode === "signup" && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                    >
                      <label className="block text-sm text-slate-300 mb-2 font-handstyle">
                        Confirm Password
                      </label>
                      <div className="relative">
                        <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500" />
                        <input
                          type={showPassword ? "text" : "password"}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Confirm your password"
                          className="w-full bg-white/5 border border-white/10 rounded-lg pl-10 pr-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500/50 transition-colors font-handstyle"
                        />
                      </div>
                    </motion.div>
                  )}

                  {/* Error Message */}
                  {displayError && (
                    <motion.div
                      role="alert"
                      initial={{ opacity: 0, y: -10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="p-3 bg-red-500/20 border border-red-500/50 rounded-lg text-red-400 text-sm font-handstyle"
                    >
                      {displayError}
                    </motion.div>
                  )}

                  {/* Submit Button */}
                  <motion.button
                    whileHover={{ scale: isLoading ? 1 : 1.02 }}
                    whileTap={{ scale: isLoading ? 1 : 0.98 }}
                    type="submit"
                    disabled={isLoading}
                    className={`w-full py-3 rounded-lg font-bold transition-all font-handstyle flex items-center justify-center gap-2 ${
                      isLoading
                        ? "bg-cyan-500/50 text-white"
                        : "bg-cyan-700 text-white hover:bg-cyan-800"
                    }`}
                  >
                    {isLoading ? (
                      <>
                        <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        Processing...
                      </>
                    ) : mode === "login" ? (
                      "Sign In"
                    ) : (
                      "Create Account"
                    )}
                  </motion.button>

                  {/* Divider + Social Login — Professional Network SSO */}
                  <div className="flex items-center gap-3 my-4">
                    <div className="flex-1 h-px bg-white/10" />
                    <span className="text-xs text-slate-500 font-handstyle">
                      or continue with
                    </span>
                    <div className="flex-1 h-px bg-white/10" />
                  </div>
                  <BlogSsoButtons />

                  {/* Terms */}
                  <p className="text-xs text-slate-500 text-center font-handstyle">
                    {mode === "signup" && (
                      <>
                        By signing up, you agree to our{" "}
                        <a href="#" className="text-cyan-400 hover:underline">
                          Terms & Conditions
                        </a>
                      </>
                    )}
                    {mode === "login" && (
                      <>
                        Don't have an account?{" "}
                        <button
                          type="button"
                          onClick={() => setMode("signup")}
                          className="text-cyan-400 hover:underline"
                        >
                          Sign up
                        </button>
                      </>
                    )}
                  </p>
                </form>
                )}
                <TranslationAttribution />
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  ));
}
