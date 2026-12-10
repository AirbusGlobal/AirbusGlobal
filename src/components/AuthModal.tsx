import React, { useState, useEffect } from 'react';
import {
  X,
  Sparkles,
  CheckCircle2,
  UserCheck,
  Key,
  RotateCcw,
  User as UserIcon,
  Building2,
  ArrowLeft,
  AlertTriangle,
  Eye,
  EyeOff,
} from 'lucide-react';
import { User } from '../types';
import { api } from '../api';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: 'login' | 'register';
  initialPortal?: 'guest' | 'owner' | null;
  onLoginSuccess: (user: User) => void;
  onLogin: (email: string, pass: string) => Promise<{ user: User }>;
  onRegister?: (data: any) => Promise<{ user: User }>;
}

function validatePassword(pw: string): string | null {
  const raw = String(pw ?? '');
  const hasLetter = /[a-zA-Z]/.test(raw) || /\p{L}/u.test(raw);
  const hasNumber = /[0-9]/.test(raw) || /\p{Nd}/u.test(raw);
  const hasSymbol = /[^a-zA-Z0-9\s]/.test(raw) && /[^\p{L}\p{N}\s]/u.test(raw);
  if (raw.length < 8 || !hasLetter || !hasNumber || !hasSymbol) {
    return 'Password must be at least 8 characters and include a mix of letters, numbers, and other characters (e.g. !@#$%).';
  }
  return null;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  initialMode = 'login',
  initialPortal = null,
  onLoginSuccess,
  onLogin,
}) => {
  const [isSignUp, setIsSignUp] = useState(initialMode === 'register');

  // Login entrance selector: Guest, Host, or Account Email
  const [selectedPortal, setSelectedPortal] = useState<'guest' | 'owner' | 'email' | null>(
    initialPortal || null
  );
  const [registerPortal, setRegisterPortal] = useState<'guest' | 'owner'>(
    initialPortal === 'owner' ? 'owner' : 'guest'
  );

  // Login state
  const [loginUsername, setLoginUsername] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Public 3-failed-attempts Recovery state (Forgot Password or Forgot Username) & Expiring Reset Token
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [showRecoveryPrompt, setShowRecoveryPrompt] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState<'none' | 'password' | 'username' | 'reset_token'>('none');
  const [recCurrentUsername, setRecCurrentUsername] = useState('');
  const [recNewPassword, setRecNewPassword] = useState('');
  const [recCurrentPassword, setRecCurrentPassword] = useState('');
  const [recNewUsername, setRecNewUsername] = useState('');
  const [resetTokenInput, setResetTokenInput] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [showResetNewPassword, setShowResetNewPassword] = useState(false);
  const [showResetConfirmPassword, setShowResetConfirmPassword] = useState(false);

  // Sign-Up State
  const [registerUsername, setRegisterUsername] = useState('');
  const [registerPassword, setRegisterPassword] = useState('');
  const [registerConfirmPassword, setRegisterConfirmPassword] = useState('');
  const [showRegisterPassword, setShowRegisterPassword] = useState(false);
  const [showRegisterConfirmPassword, setShowRegisterConfirmPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setIsSignUp(initialMode === 'register');
      setSelectedPortal(initialPortal || null);
      setRegisterPortal(initialPortal === 'owner' ? 'owner' : 'guest');
      setLoginUsername('');
      setLoginEmail('');
      setLoginPassword('');
      setShowLoginPassword(false);
      setFailedAttempts(0);
      setShowRecoveryPrompt(false);
      setRecoveryMode('none');
      setRecCurrentUsername('');
      setRecNewPassword('');
      setRecCurrentPassword('');
      setRecNewUsername('');
      setResetTokenInput('');
      setResetNewPassword('');
      setResetConfirmPassword('');
      setShowResetNewPassword(false);
      setShowResetConfirmPassword(false);
      setError(null);
      setRegisterUsername('');
      setRegisterPassword('');
      setRegisterConfirmPassword('');
      setShowRegisterPassword(false);
      setShowRegisterConfirmPassword(false);
    }
  }, [isOpen, initialMode, initialPortal]);

  if (!isOpen) return null;

  const beginRequiredResetFlow = async (identifier: string, portal: 'guest' | 'owner' | 'email', initialError?: string) => {
    try {
      const resetRes = await api.requestPasswordReset({ identifier, portal });
      if (resetRes.resetToken) {
        setResetTokenInput(resetRes.resetToken);
      }
    } catch {
      // User can also paste a support reset token manually
    }
    setRecoveryMode('reset_token');
    setError(initialError || 'Password reset is required for this account before signing in. Set a new password below.');
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (selectedPortal === 'email') {
      const cleanEmail = loginEmail.trim();
      if (!cleanEmail || !loginPassword) {
        setError('Please enter your email address and password.');
        return;
      }
      setLoading(true);
      try {
        const res = await onLogin(cleanEmail, loginPassword);
        onLoginSuccess(res.user);
        onClose();
      } catch (err: any) {
        if (err?.code === 'PASSWORD_RESET_REQUIRED' || err?.requireReset) {
          await beginRequiredResetFlow(cleanEmail, 'email', err.message);
        } else {
          setError(err?.message || 'Could not complete sign-in. Please try again.');
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!selectedPortal) {
      setError('Please select a login option first.');
      return;
    }

    const cleanLoginUsername = loginUsername.trim();
    if (!cleanLoginUsername || !loginPassword) {
      setError('Please enter your username or email and password.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.loginPortal(selectedPortal, cleanLoginUsername, loginPassword);
      setFailedAttempts(0);
      setShowRecoveryPrompt(false);
      onLoginSuccess(res.user);
      onClose();
    } catch (err: any) {
      if (err?.code === 'PASSWORD_RESET_REQUIRED' || err?.requireReset) {
        await beginRequiredResetFlow(cleanLoginUsername, selectedPortal, err.message);
      } else {
        const nextCount = typeof err.failedAttempts === 'number' ? err.failedAttempts : failedAttempts + 1;
        setFailedAttempts(nextCount);
        if (nextCount >= 3 || err.showRecovery) {
          setShowRecoveryPrompt(true);
        }
        setError(err?.message || 'Could not complete sign-in. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPortal || recoveryMode === 'none') return;
    setError(null);

    if (recoveryMode === 'reset_token') {
      if (!resetTokenInput.trim() || !resetNewPassword) {
        setError('Reset token and new password are required.');
        return;
      }
      const pwErr = validatePassword(resetNewPassword);
      if (pwErr) {
        setError(pwErr);
        return;
      }
      if (resetNewPassword !== resetConfirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      setLoading(true);
      try {
        const res = await api.confirmPasswordReset({
          token: resetTokenInput.trim(),
          newPassword: resetNewPassword,
        });
        setFailedAttempts(0);
        setShowRecoveryPrompt(false);
        setRecoveryMode('none');
        onLoginSuccess(res.user);
        onClose();
      } catch (err: any) {
        setError(err?.message || 'Could not reset password. Please check your reset token.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (selectedPortal === 'email') return;

    if (recoveryMode === 'password') {
      if (!recCurrentUsername.trim() || !recNewPassword) {
        setError('Enter your exact current username and a new password.');
        return;
      }
      const recPwErr = validatePassword(recNewPassword);
      if (recPwErr) {
        setError(recPwErr);
        return;
      }
    } else if (recoveryMode === 'username') {
      if (!recCurrentPassword || !recNewUsername.trim()) {
        setError('Enter your current password and choose a new unique username.');
        return;
      }
    }

    setLoading(true);
    try {
      const res = await api.recoverCredential({
        portal: selectedPortal,
        mode: recoveryMode,
        currentUsername: recCurrentUsername.trim(),
        newPassword: recNewPassword,
        currentPassword: recCurrentPassword,
        newUsername: recNewUsername,
      });
      setFailedAttempts(0);
      setShowRecoveryPrompt(false);
      setRecoveryMode('none');
      onLoginSuccess(res.user);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Could not recover credentials. Please check your input.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Public Sign-Up: Username + Password only
    if (!registerUsername.trim() || !registerPassword) {
      setError('Please choose a unique username and password.');
      return;
    }
    const regPwErr = validatePassword(registerPassword);
    if (regPwErr) {
      setError(regPwErr);
      return;
    }
    if (registerPassword !== registerConfirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.registerPortal({
        portal: registerPortal,
        username: registerUsername.trim(),
        password: registerPassword,
      });
      onLoginSuccess(res.user);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  // Demo 1-click login helper (uses strictly isolated Guest or Host credentials)
  const handleQuickDemo = async (portal: 'guest' | 'owner', username: string, password: string) => {
    setLoading(true);
    setError(null);
    setSelectedPortal(portal);
    try {
      const res = await api.loginPortal(portal, username, password);
      onLoginSuccess(res.user);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Could not log in demo account.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-[880px] my-auto">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute -top-3 -right-3 sm:-top-4 sm:-right-4 z-50 bg-[#ff2e93] text-white p-2 rounded-full shadow-lg hover:scale-110 active:scale-95 transition-all cursor-pointer"
          title="Close dialog"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Neon Sliding Container */}
        <div className={`neon-auth-container ${isSignUp ? 'is-signup' : ''}`}>
          {/* Animated Angled Neon Gradient Backdrop */}
          <div className="neon-auth-bg" />

          {/* PANEL 1: Form Login / Portal Entrance / Recovery */}
          <div className="neon-auth-panel form-login overflow-y-auto max-h-[82vh]">
            {!selectedPortal ? (
              /* STEP 1: PORTAL ENTRANCE SELECTION */
              <div className="space-y-4">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-extrabold font-heading text-white tracking-tight mb-1.5 drop-shadow-[0_0_12px_#ff2e93]">
                    Choose Login Entrance
                  </h2>
                  <p className="text-xs text-stone-300">
                    Guest and Host accounts are strictly separate. Select which dashboard you are signing into:
                  </p>
                </div>

                <div className="space-y-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPortal('guest');
                      setShowLoginPassword(false);
                      setFailedAttempts(0);
                      setShowRecoveryPrompt(false);
                      setRecoveryMode('none');
                      setError(null);
                    }}
                    className="w-full p-4 rounded-2xl bg-gradient-to-r from-[#22d3ee]/15 to-cyan-950/50 hover:from-[#22d3ee]/25 hover:to-cyan-900/60 border border-[#22d3ee]/50 text-left transition-all cursor-pointer group flex items-center gap-3.5"
                  >
                    <div className="w-11 h-11 rounded-xl bg-[#22d3ee]/20 text-[#22d3ee] flex items-center justify-center shrink-0">
                      <UserIcon className="w-5 h-5" />
                    </div>
                    <div className="flex-1">
                      <div className="text-sm font-extrabold text-white group-hover:text-[#22d3ee] transition-colors">
                        Login to Guest
                      </div>
                      <div className="text-[11px] text-stone-300">
                        Book video stays, manage Guest Wallet &amp; trips
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPortal('owner');
                      setShowLoginPassword(false);
                      setFailedAttempts(0);
                      setShowRecoveryPrompt(false);
                      setRecoveryMode('none');
                      setError(null);
                    }}
                    className="w-full p-4 rounded-2xl bg-gradient-to-r from-[#ff2e93]/15 to-purple-950/50 hover:from-[#ff2e93]/25 hover:to-purple-900/60 border border-[#ff2e93]/50 text-left transition-all cursor-pointer group flex items-center gap-3.5"
                  >
                    <div className="w-11 h-11 rounded-xl bg-[#ff2e93]/20 text-[#ff2e93] flex items-center justify-center shrink-0">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div className="flex-1">
                      <div className="text-sm font-extrabold text-white group-hover:text-[#ff2e93] transition-colors">
                        Login to Host
                      </div>
                      <div className="text-[11px] text-stone-300">
                        Manage property listings, subscriptions &amp; Host earnings
                      </div>
                    </div>
                  </button>
                </div>

                <div className="pt-2 space-y-1.5 text-center">
                  <p className="text-xs text-stone-400">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setShowLoginPassword(false);
                        setSelectedPortal('email');
                      }}
                      className="text-stone-200 hover:text-white font-semibold underline cursor-pointer"
                    >
                      Sign in with Account Email
                    </button>
                  </p>
                  <p className="text-xs text-stone-400">
                    New to AirBus?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setIsSignUp(true);
                      }}
                      className="text-[#22d3ee] font-bold hover:underline cursor-pointer"
                    >
                      Sign Up
                    </button>
                  </p>
                </div>
              </div>
            ) : selectedPortal === 'email' && recoveryMode === 'none' ? (
              /* NEUTRAL ACCOUNT EMAIL + PASSWORD SIGN-IN */
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border bg-stone-800 text-stone-200 border-stone-600">
                    Account Sign In
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPortal(null);
                      setShowLoginPassword(false);
                      setError(null);
                    }}
                    className="text-[11px] text-stone-400 hover:text-white underline cursor-pointer"
                  >
                    Switch Entrance
                  </button>
                </div>

                <h2 className="text-2xl sm:text-3xl font-extrabold font-heading text-white tracking-tight mb-1 drop-shadow-[0_0_12px_#ff2e93]">
                  Sign In
                </h2>
                <p className="text-[11px] text-stone-300 mb-4">
                  Sign in with your AirBus account email and password.
                </p>

                <form onSubmit={handleLoginSubmit} className="space-y-3.5">
                  <div>
                    <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      value={loginEmail}
                      onChange={e => setLoginEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="neon-input"
                      autoComplete="email"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-1">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        type={showLoginPassword ? 'text' : 'password'}
                        value={loginPassword}
                        onChange={e => setLoginPassword(e.target.value)}
                        placeholder="••••••••"
                        className="neon-input pr-10"
                        autoComplete="current-password"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPassword(prev => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200 cursor-pointer"
                        aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      >
                        {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {error && (
                    <div className="p-2.5 bg-red-950/80 border border-red-500/50 rounded-lg text-xs text-red-200">
                      {error}
                    </div>
                  )}

                  <button type="submit" disabled={loading} className="neon-btn w-full text-sm">
                    {loading ? 'Signing in...' : 'Sign In'}
                  </button>
                </form>
              </div>
            ) : recoveryMode !== 'none' ? (
              /* RECOVERY FLOW: Reset Token OR Forgot Password OR Forgot Username */
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryMode('none');
                    setError(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs text-stone-300 hover:text-white cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>
                    Back to {selectedPortal === 'owner' ? 'Host' : selectedPortal === 'guest' ? 'Guest' : 'Sign In'}
                  </span>
                </button>

                <div className="flex items-center gap-2">
                  <RotateCcw className="w-5 h-5 text-[#22d3ee]" />
                  <h2 className="text-xl font-extrabold font-heading text-white tracking-tight">
                    {recoveryMode === 'reset_token'
                      ? 'Set New Password'
                      : recoveryMode === 'password'
                      ? 'Reset Password'
                      : 'Reset Username'}
                  </h2>
                </div>
                <p className="text-xs text-stone-300">
                  {recoveryMode === 'reset_token'
                    ? 'Enter your one-time expiring reset token and choose a new unique password.'
                    : recoveryMode === 'password'
                    ? `Enter your exact ${selectedPortal === 'owner' ? 'Host' : 'Guest'} username to set a new unique password and sign in.`
                    : `Enter your exact ${selectedPortal === 'owner' ? 'Host' : 'Guest'} password to set a new unique username and sign in.`}
                </p>

                <form onSubmit={handleRecoverySubmit} className="space-y-3">
                  {recoveryMode === 'reset_token' ? (
                    <>
                      <div>
                        <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-1">
                          One-Time Reset Token (Expires in 15 min)
                        </label>
                        <input
                          type="text"
                          value={resetTokenInput}
                          onChange={e => setResetTokenInput(e.target.value)}
                          placeholder="Paste reset token"
                          className="neon-input text-xs font-mono"
                          required
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-1">
                          New Password (8+ chars, letters, numbers &amp; symbols)
                        </label>
                        <div className="relative">
                          <input
                            type={showResetNewPassword ? 'text' : 'password'}
                            value={resetNewPassword}
                            onChange={e => setResetNewPassword(e.target.value)}
                            placeholder="Choose a strong password"
                            className="neon-input text-xs pr-10"
                            minLength={8}
                            required
                          />
                          <button
                            type="button"
                            onClick={() => setShowResetNewPassword(prev => !prev)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200 cursor-pointer"
                            aria-label={showResetNewPassword ? 'Hide password' : 'Show password'}
                          >
                            {showResetNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-1">
                          Repeat Password
                        </label>
                        <div className="relative">
                          <input
                            type={showResetConfirmPassword ? 'text' : 'password'}
                            value={resetConfirmPassword}
                            onChange={e => setResetConfirmPassword(e.target.value)}
                            placeholder="Repeat password"
                            className="neon-input text-xs pr-10"
                            required
                          />
                          <button
                            type="button"
                            onClick={() => setShowResetConfirmPassword(prev => !prev)}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200 cursor-pointer"
                            aria-label={showResetConfirmPassword ? 'Hide repeat password' : 'Show repeat password'}
                          >
                            {showResetConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </>
                  ) : recoveryMode === 'password' ? (
                    <>
                      <div>
                        <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-1">
                          Exact Current Username
                        </label>
                        <input
                          type="text"
                          value={recCurrentUsername}
                          onChange={e => setRecCurrentUsername(e.target.value)}
                          placeholder="Exact case & punctuation"
                          className="neon-input text-xs"
                          required
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-1">
                          New Unique Password (8+ chars, letters, numbers &amp; symbols)
                        </label>
                        <input
                          type="password"
                          value={recNewPassword}
                          onChange={e => setRecNewPassword(e.target.value)}
                          placeholder="Choose a unique password"
                          className="neon-input text-xs"
                          required
                          minLength={8}
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-1">
                          Exact Current Password
                        </label>
                        <input
                          type="password"
                          value={recCurrentPassword}
                          onChange={e => setRecCurrentPassword(e.target.value)}
                          placeholder="Exact case & punctuation"
                          className="neon-input text-xs"
                          required
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-1">
                          New Unique Username
                        </label>
                        <input
                          type="text"
                          value={recNewUsername}
                          onChange={e => setRecNewUsername(e.target.value)}
                          placeholder="Choose a unique username"
                          className="neon-input text-xs"
                          required
                        />
                      </div>
                    </>
                  )}

                  {error && (
                    <div className="p-2.5 bg-red-950/80 border border-red-500/50 rounded-lg text-xs text-red-200">
                      {error}
                    </div>
                  )}

                  <button type="submit" disabled={loading} className="neon-btn w-full text-xs font-bold py-2.5">
                    {loading ? 'Updating & Signing In...' : 'Update & Sign In'}
                  </button>
                </form>
              </div>
            ) : (
              /* STEP 2: SELECTED PORTAL LOGIN FORM (Guest Login OR Host Login) */
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span
                    className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border ${
                      selectedPortal === 'owner'
                        ? 'bg-[#ff2e93]/20 text-[#ff2e93] border-[#ff2e93]/40'
                        : 'bg-[#22d3ee]/20 text-[#22d3ee] border-[#22d3ee]/40'
                    }`}
                  >
                    {selectedPortal === 'owner' ? 'Host Entrance' : 'Guest Entrance'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPortal(null);
                      setShowLoginPassword(false);
                      setFailedAttempts(0);
                      setShowRecoveryPrompt(false);
                      setError(null);
                    }}
                    className="text-[11px] text-stone-400 hover:text-white underline cursor-pointer"
                  >
                    Switch Entrance
                  </button>
                </div>

                <h2 className="text-2xl sm:text-3xl font-extrabold font-heading text-white tracking-tight mb-1 drop-shadow-[0_0_12px_#ff2e93]">
                  {selectedPortal === 'owner' ? 'Host Login' : 'Guest Login'}
                </h2>
                <p className="text-[11px] text-stone-300 mb-4">
                  {selectedPortal === 'owner'
                    ? 'Authenticates against Host credentials only & opens Host Dashboard.'
                    : 'Authenticates against Guest credentials only & opens Guest Dashboard.'}
                </p>

                <form onSubmit={handleLoginSubmit} className="space-y-3.5">
                  <div>
                    <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-1">
                      Username or Email
                    </label>
                    <input
                      type="text"
                      value={loginUsername}
                      onChange={e => setLoginUsername(e.target.value)}
                      placeholder={selectedPortal === 'owner' ? 'e.g. DavidMutua or owner@airbus.ke' : 'e.g. SarahWanjiku or guest@airbus.ke'}
                      className="neon-input"
                      autoComplete="username"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-1">
                      Password (Exact Case &amp; Punctuation)
                    </label>
                    <div className="relative">
                      <input
                        type={showLoginPassword ? 'text' : 'password'}
                        value={loginPassword}
                        onChange={e => setLoginPassword(e.target.value)}
                        placeholder="••••••••"
                        className="neon-input pr-10"
                        autoComplete="current-password"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPassword(prev => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200 cursor-pointer"
                        aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      >
                        {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {error && (
                    <div className="p-2.5 bg-red-950/80 border border-red-500/50 rounded-lg text-xs text-red-200">
                      {error}
                    </div>
                  )}

                  {/* Recovery prompt after 3 failed attempts */}
                  {showRecoveryPrompt && (
                    <div className="p-3 rounded-xl bg-amber-950/70 border border-amber-500/60 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>Need help signing in? ({failedAttempts} failed attempts)</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setRecoveryMode('password');
                          }}
                          className="py-1.5 px-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold text-xs cursor-pointer transition-colors"
                        >
                          Forgot Password
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setRecoveryMode('username');
                          }}
                          className="py-1.5 px-2.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-white border border-stone-600 font-bold text-xs cursor-pointer transition-colors"
                        >
                          Forgot Username
                        </button>
                      </div>
                    </div>
                  )}

                  <button type="submit" disabled={loading} className="neon-btn w-full text-sm">
                    {loading
                      ? 'Authenticating...'
                      : selectedPortal === 'owner'
                      ? 'Login to Host'
                      : 'Login to Guest'}
                  </button>

                  <p className="text-center text-xs text-stone-400 mt-3">
                    Need a {selectedPortal === 'owner' ? 'Host' : 'Guest'} account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        if (selectedPortal === 'owner' || selectedPortal === 'guest') {
                          setRegisterPortal(selectedPortal);
                        }
                        setIsSignUp(true);
                      }}
                      className="text-[#22d3ee] font-bold hover:underline cursor-pointer"
                    >
                      Sign Up as {selectedPortal === 'owner' ? 'Host' : 'Guest'}
                    </button>
                  </p>
                </form>
              </div>
            )}
          </div>

          {/* PANEL 2: Info Welcome Back (Right side when login is active) */}
          <div className="neon-auth-panel info-login">
            <div className="max-w-[280px]">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 backdrop-blur-sm text-xs font-bold text-white mb-3">
                <Sparkles className="w-3.5 h-3.5 text-yellow-300" />
                AirBus Video Platform
              </div>
              <h2 className="text-3xl font-extrabold font-heading text-white tracking-tight mb-3">
                WELCOME BACK!
              </h2>
              <p className="text-xs text-white/90 leading-relaxed font-medium">
                Choose Login to Guest, Login to Host, or sign in with your account email. Guest and Host portals have isolated credentials and private wallets.
              </p>
            </div>
          </div>

          {/* PANEL 3: Info Hello Friend (Left side when register is active) */}
          <div className="neon-auth-panel info-register">
            <div className="max-w-[280px]">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 backdrop-blur-sm text-xs font-bold text-white mb-3">
                <CheckCircle2 className="w-3.5 h-3.5 text-cyan-300" />
                Join the Network
              </div>
              <h2 className="text-3xl font-extrabold font-heading text-white tracking-tight mb-3">
                HELLO, FRIEND!
              </h2>
              <p className="text-xs text-white/90 leading-relaxed font-medium">
                Create a Guest or Host account with a unique username and unique password. Your password is case- and punctuation-sensitive.
              </p>
            </div>
          </div>

          {/* PANEL 4: Form Register (Right side when register is active) */}
          <div className="neon-auth-panel form-register overflow-y-auto max-h-[82vh]">
            <h2 className="text-3xl font-extrabold font-heading text-white tracking-tight mb-2 drop-shadow-[0_0_12px_#ff2e93]">
              Sign Up
            </h2>

            <div className="flex gap-2 mb-3">
              <button
                type="button"
                onClick={() => setRegisterPortal('guest')}
                className={`flex-1 py-1.5 px-2 rounded-full text-xs font-bold transition-all border cursor-pointer flex items-center justify-center gap-1 ${
                  registerPortal === 'guest'
                    ? 'bg-[#22d3ee] text-stone-950 border-[#22d3ee] shadow-[0_0_12px_#22d3ee]'
                    : 'border-white/20 text-stone-300 hover:border-white/50 bg-black/30'
                }`}
              >
                <UserIcon className="w-3 h-3" />
                <span>Guest Sign Up</span>
              </button>
              <button
                type="button"
                onClick={() => setRegisterPortal('owner')}
                className={`flex-1 py-1.5 px-2 rounded-full text-xs font-bold transition-all border cursor-pointer flex items-center justify-center gap-1 ${
                  registerPortal === 'owner'
                    ? 'bg-[#ff2e93] text-white border-[#ff2e93] shadow-[0_0_12px_#ff2e93]'
                    : 'border-white/20 text-stone-300 hover:border-white/50 bg-black/30'
                }`}
              >
                <UserCheck className="w-3 h-3" />
                <span>Host Sign Up</span>
              </button>
            </div>

            <form onSubmit={handleRegisterSubmit} className="space-y-3">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-0.5">
                  Username (Unique Across AirBus)
                </label>
                <input
                  type="text"
                  value={registerUsername}
                  onChange={e => setRegisterUsername(e.target.value)}
                  placeholder="Choose a unique username"
                  className="neon-input text-xs"
                  autoComplete="username"
                  required
                />
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-0.5">
                  Password (Unique · 8+ chars, letters, numbers &amp; symbols)
                </label>
                <div className="relative">
                  <input
                    type={showRegisterPassword ? 'text' : 'password'}
                    value={registerPassword}
                    onChange={e => setRegisterPassword(e.target.value)}
                    placeholder="••••••••"
                    className="neon-input text-xs pr-10"
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowRegisterPassword(prev => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200 cursor-pointer"
                    aria-label={showRegisterPassword ? 'Hide password' : 'Show password'}
                  >
                    {showRegisterPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-stone-300 block mb-0.5">
                  Repeat Password
                </label>
                <div className="relative">
                  <input
                    type={showRegisterConfirmPassword ? 'text' : 'password'}
                    value={registerConfirmPassword}
                    onChange={e => setRegisterConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="neon-input text-xs pr-10"
                    autoComplete="new-password"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowRegisterConfirmPassword(prev => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200 cursor-pointer"
                    aria-label={showRegisterConfirmPassword ? 'Hide repeat password' : 'Show repeat password'}
                  >
                    {showRegisterConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="p-2 bg-red-950/80 border border-red-500/50 rounded-lg text-xs text-red-200">
                  {error}
                </div>
              )}

              <button type="submit" disabled={loading} className="neon-btn w-full text-xs font-bold py-2.5">
                {loading
                  ? 'Creating Account...'
                  : `Create ${registerPortal === 'owner' ? 'Host' : 'Guest'} Account`}
              </button>

              <p className="text-center text-xs text-stone-400 mt-2">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    if (selectedPortal !== null && selectedPortal !== 'email') {
                      setSelectedPortal(registerPortal);
                    }
                    setIsSignUp(false);
                  }}
                  className="text-[#22d3ee] font-bold hover:underline cursor-pointer"
                >
                  Login
                </button>
              </p>
            </form>
          </div>
        </div>

        {/* Frictionless One-Click Demo Profiles */}
        <div className="mt-4 p-3 bg-stone-900/90 border border-stone-700 rounded-xl backdrop-blur-md text-white shadow-2xl">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-stone-300 flex items-center gap-1.5">
              <Key className="w-3.5 h-3.5 text-amber-400" />
              1-Click Demo Entrances (Separate Guest &amp; Host Credentials):
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleQuickDemo('guest', 'SarahWanjiku', 'Sarah$Nairobi88!')}
              className="px-3 py-2 bg-stone-800 hover:bg-stone-700 border border-stone-600 rounded-lg text-left transition-all group cursor-pointer"
            >
              <div className="text-xs font-bold text-white group-hover:text-[#22d3ee] transition-colors flex items-center justify-between">
                <span>Login to Guest · SarahWanjiku</span>
                <span className="text-[10px] bg-cyan-950/80 border border-cyan-500/40 px-1.5 py-0.5 rounded text-cyan-300">
                  GUEST
                </span>
              </div>
              <div className="text-[10px] text-emerald-400 mt-0.5">→ Opens Guest Dashboard &amp; Wallet</div>
            </button>

            <button
              type="button"
              onClick={() => handleQuickDemo('owner', 'DavidMutua', 'Mutua@Westlands91#')}
              className="px-3 py-2 bg-stone-800 hover:bg-stone-700 border border-stone-600 rounded-lg text-left transition-all group cursor-pointer"
            >
              <div className="text-xs font-bold text-white group-hover:text-[#ff2e93] transition-colors flex items-center justify-between">
                <span>Login to Host · DavidMutua</span>
                <span className="text-[10px] bg-pink-950/80 border border-pink-500/40 px-1.5 py-0.5 rounded text-pink-300">
                  HOST
                </span>
              </div>
              <div className="text-[10px] text-purple-400 mt-0.5">→ Opens Host Dashboard &amp; Listings</div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
