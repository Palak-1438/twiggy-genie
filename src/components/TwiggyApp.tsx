"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronRight,
  Clock,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Trash2,
  Truck,
  User as UserIcon,
  Utensils,
  XCircle,
} from "lucide-react";
import type {
  CartView,
  ChatTurnMessage,
  DishWithSafety,
  OrderPreview,
  OrderRecord,
  SanitizedRestaurant,
  UserProfile,
} from "@/lib/types";

const DEMO_ACCOUNTS = [
  { label: "Aarav (Bengaluru • Veg • No Peanut)", email: "aarav@twiggy.local", password: "password123" },
  { label: "Meera (Mumbai • Jain • No Gluten)", email: "meera@twiggy.local", password: "password123" },
  { label: "Karthik (Chennai • Non-Veg • No Shellfish)", email: "karthik@twiggy.local", password: "password123" },
  { label: "Neha (Delhi • Veg • No Dairy)", email: "neha@twiggy.local", password: "password123" },
];

const QUICK_PROMPTS = [
  "Order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
  "Something nice",
  "I want prawn curry",
  "Order 10 paneer biryanis for the office",
  "Order from Dosa Junction 7, whatever they recommend",
  "Make it two",
];

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

interface SavedAccountEntry {
  email: string;
  name: string;
  city: string;
  diet: UserProfile["diet"];
  allergens: string[];
  token: string;
}

const SAVED_ACCOUNTS_KEY = "twiggy_saved_accounts";

function formatAccountLabel(a: {
  name: string;
  city: string;
  diet: string;
  allergens: string[];
}) {
  const allergenTag =
    a.allergens.length > 0 ? ` • No ${a.allergens.join(", ")}` : "";
  return `${a.name} (${a.city} • ${a.diet.toUpperCase()}${allergenTag})`;
}

export default function TwiggyApp() {
  const [token, setToken] = useState<string>("");
  const [user, setUser] = useState<UserProfile | null>(null);
  const [health, setHealth] = useState<{
    restaurants: number;
    dishes: number;
    gemini_configured: boolean;
  } | null>(null);

  // Auth / profile UI state
  const [authMode, setAuthMode] = useState<"demo" | "login" | "register">("demo");
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [regCity, setRegCity] = useState("Bengaluru");
  const [regDiet, setRegDiet] = useState<UserProfile["diet"]>("veg");
  const [regAllergens, setRegAllergens] = useState<string[]>([]);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccountEntry[]>([]);
  const [showProfileEdit, setShowProfileEdit] = useState(false);

  // Catalog state
  const [searchQuery, setSearchQuery] = useState("");
  const [cuisineFilter, setCuisineFilter] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const [restaurants, setRestaurants] = useState<SanitizedRestaurant[]>([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState<SanitizedRestaurant | null>(null);
  const [menuDishes, setMenuDishes] = useState<DishWithSafety[]>([]);
  const [menuFilteredCount, setMenuFilteredCount] = useState(0);

  // Cart, Preview, Orders
  const [cart, setCart] = useState<CartView | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [highValueAck, setHighValueAck] = useState(false);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [statusNotice, setStatusNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Genie Chat state
  const [sessionId, setSessionId] = useState<string>("");
  const [messages, setMessages] = useState<ChatTurnMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);

  const authHeaders = useCallback(
    (extra?: Record<string, string>) => ({
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extra,
    }),
    [token]
  );

  const notify = (type: "ok" | "err", text: string) => {
    setStatusNotice({ type, text });
    setTimeout(() => {
      setStatusNotice((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  };

  const upsertSavedAccount = useCallback(
    (profile: UserProfile, accountToken: string) => {
      if (DEMO_ACCOUNTS.some((d) => d.email === profile.email)) return;
      setSavedAccounts((prev) => {
        const entry: SavedAccountEntry = {
          email: profile.email,
          name: profile.name,
          city: profile.city,
          diet: profile.diet,
          allergens: profile.allergens,
          token: accountToken,
        };
        const next = [
          ...prev.filter((a) => a.email !== profile.email),
          entry,
        ];
        try {
          localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    []
  );

  // Initial health check & auto-login default demo user
  useEffect(() => {
    try {
      const rawSaved = localStorage.getItem(SAVED_ACCOUNTS_KEY);
      if (rawSaved) {
        const parsed = JSON.parse(rawSaved) as SavedAccountEntry[];
        if (Array.isArray(parsed)) setSavedAccounts(parsed);
      }
    } catch {
      // ignore malformed localStorage
    }

    fetch("/api/health")
      .then((r) => r.json())
      .then((d) => setHealth(d))
      .catch(() => {});

    const savedToken = localStorage.getItem("twiggy_token");
    if (savedToken) {
      fetch("/api/auth/me", {
        headers: { Authorization: `Bearer ${savedToken}` },
      })
        .then(async (r) => {
          if (!r.ok) throw new Error("expired");
          const data = await r.json();
          setToken(savedToken);
          setUser(data.user);
          upsertSavedAccount(data.user, savedToken);
        })
        .catch(() => {
          localStorage.removeItem("twiggy_token");
          loginWithCredentials("aarav@twiggy.local", "password123");
        });
    } else {
      loginWithCredentials("aarav@twiggy.local", "password123");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const switchToTokenSession = async (account: SavedAccountEntry) => {
    try {
      const res = await fetch("/api/auth/me", {
        headers: { Authorization: `Bearer ${account.token}` },
      });
      if (!res.ok) {
        setEmailInput(account.email);
        setPasswordInput("");
        setAuthMode("login");
        notify("err", `Session expired for ${account.email}. Please sign in.`);
        return;
      }
      const data = await res.json();
      localStorage.setItem("twiggy_token", account.token);
      setToken(account.token);
      setUser(data.user);
      upsertSavedAccount(data.user, account.token);
      setPreview(null);
      setHighValueAck(false);
      setSessionId("");
      setMessages([]);
      setSelectedRestaurant(null);
      setMenuDishes([]);
      notify("ok", `Switched to ${data.user.name}`);
    } catch {
      notify("err", "Failed to switch user session.");
    }
  };

  const loginWithCredentials = async (email: string, password: string) => {
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify("err", data.error || "Login failed");
        return;
      }
      localStorage.setItem("twiggy_token", data.token);
      setToken(data.token);
      setUser(data.user);
      upsertSavedAccount(data.user, data.token);
      setAuthMode("demo");
      setPreview(null);
      setHighValueAck(false);
      setSessionId("");
      setMessages([]);
      setSelectedRestaurant(null);
      setMenuDishes([]);
      notify("ok", `Signed in as ${data.user.name}`);
    } catch {
      notify("err", "Network error while signing in.");
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await loginWithCredentials(emailInput, passwordInput);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: nameInput.trim() || "Guest User",
          email: emailInput.trim(),
          password: passwordInput,
          city: regCity,
          diet: regDiet,
          allergens: regAllergens,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify("err", data.error || "Registration failed");
        return;
      }
      localStorage.setItem("twiggy_token", data.token);
      setToken(data.token);
      setUser(data.user);
      upsertSavedAccount(data.user, data.token);
      setAuthMode("demo");
      setNameInput("");
      setEmailInput("");
      setPasswordInput("");
      setRegAllergens([]);
      setPreview(null);
      setHighValueAck(false);
      setSessionId("");
      setMessages([]);
      setSelectedRestaurant(null);
      setMenuDishes([]);
      notify("ok", `Created & switched to ${data.user.name} (${data.user.email})`);
    } catch {
      notify("err", "Failed to register.");
    }
  };

  const loadRestaurants = useCallback(async () => {
    const params = new URLSearchParams();
    if (user?.city) params.set("city", user.city);
    if (searchQuery.trim()) params.set("query", searchQuery.trim());
    if (cuisineFilter) params.set("cuisine", cuisineFilter);
    if (showClosed) params.set("open_only", "false");
    params.set("limit", "25");

    const res = await fetch(`/api/restaurants?${params.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (res.ok) {
      const data = await res.json();
      setRestaurants(data.restaurants || []);
    }
  }, [user?.city, searchQuery, cuisineFilter, showClosed, token]);

  const loadCart = useCallback(async () => {
    if (!token) return;
    const res = await fetch("/api/cart", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) setCart(await res.json());
  }, [token]);

  const loadOrders = useCallback(async () => {
    if (!token) return;
    const res = await fetch("/api/orders", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      setOrders(data.orders || []);
    }
  }, [token]);

  useEffect(() => {
    if (user && token) {
      loadRestaurants();
      loadCart();
      loadOrders();
    }
  }, [user, token, loadRestaurants, loadCart, loadOrders]);

  // Poll active non-terminal orders every 5s to display live lifecycle progression
  useEffect(() => {
    if (!token) return;
    const hasActive = orders.some(
      (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
    );
    if (!hasActive) return;
    const id = setInterval(() => {
      loadOrders();
    }, 5000);
    return () => clearInterval(id);
  }, [orders, token, loadOrders]);

  const openMenu = async (rest: SanitizedRestaurant) => {
    setSelectedRestaurant(rest);
    const res = await fetch(
      `/api/restaurants/${encodeURIComponent(rest.id)}/menu?include_unsafe=true`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} }
    );
    if (res.ok) {
      const data = await res.json();
      setMenuDishes(data.dishes || []);
      setMenuFilteredCount(
        (data.dishes || []).filter((d: DishWithSafety) => !d.safe).length
      );
    }
  };

  const mutateCart = async (
    dishId: string,
    quantity: number,
    action: "add" | "set" | "remove",
    clearExisting = false
  ) => {
    const res = await fetch("/api/cart/items", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        dish_id: dishId,
        quantity,
        action,
        clear_existing: clearExisting,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      if (data.code === "DIFFERENT_RESTAURANT_IN_CART") {
        if (window.confirm(`${data.error}\n\nClear existing cart and add this item?`)) {
          return mutateCart(dishId, quantity, action, true);
        }
        return;
      }
      notify("err", data.error || "Cart update failed");
      return;
    }
    setCart(data);
    setPreview(null);
    setHighValueAck(false);
    notify("ok", "Cart updated");
  };

  const handleClearCart = async () => {
    const res = await fetch("/api/cart", {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (res.ok) {
      setCart(await res.json());
      setPreview(null);
      setHighValueAck(false);
    }
  };

  const handlePreviewOrder = async () => {
    const res = await fetch("/api/orders/preview", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok) {
      notify("err", data.error || "Preview failed");
      return;
    }
    setPreview(data);
    setHighValueAck(false);
    notify("ok", `Preview generated (ID: ${data.confirmation_id})`);
  };

  const handlePlaceOrder = async () => {
    if (!preview) return;
    if (preview.requires_high_value_confirm && !highValueAck) {
      notify(
        "err",
        `Order exceeds ₹2,000 (₹${preview.pricing.total_amount}). Tick the additional confirmation checkbox first.`
      );
      return;
    }
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        confirmation_id: preview.confirmation_id,
        confirm_high_value: preview.requires_high_value_confirm
          ? highValueAck
          : false,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify("err", data.error || "Order placement failed");
      return;
    }
    setPreview(null);
    setHighValueAck(false);
    await Promise.all([loadCart(), loadOrders()]);
    notify("ok", `Order ${data.order.id} placed!`);
  };

  const handleAdvanceOrder = async (orderId: string) => {
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/advance`, {
      method: "POST",
      headers: authHeaders(),
    });
    if (res.ok) loadOrders();
  };

  const handleCancelOrder = async (orderId: string) => {
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ reason: "User requested cancellation in app" }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify("err", data.error || "Cancel failed");
      return;
    }
    loadOrders();
    notify("ok", `Order ${orderId} cancelled`);
  };

  const handleProfileSave = async (patch: Partial<UserProfile>) => {
    const res = await fetch("/api/auth/me", {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      notify("err", data.error || "Failed to update profile");
      return;
    }
    setUser(data.user);
    if (token) upsertSavedAccount(data.user, token);
    setShowProfileEdit(false);
    setPreview(null);
    notify("ok", "Profile updated");
  };

  const sendChatMessage = async (textOverride?: string) => {
    const text = (textOverride ?? chatInput).trim();
    if (!text || chatBusy || !token) return;
    setChatBusy(true);
    if (!textOverride) setChatInput("");

    const optimisticUser: ChatTurnMessage = {
      id: `temp_${Date.now()}`,
      role: "user",
      content: text,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          message: text,
          session_id: sessionId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `err_${Date.now()}`,
            role: "assistant",
            content: `⚠️ ${data.error || "Chat request failed"}`,
            timestamp: new Date().toISOString(),
          },
        ]);
        return;
      }
      setSessionId(data.session_id);
      setMessages(data.messages || []);
      if (data.cart) setCart(data.cart);
      else loadCart();
      if (data.preview) setPreview(data.preview);
      if (data.order) {
        setPreview(null);
        loadOrders();
      }
    } catch {
      notify("err", "Failed to reach Genie chat endpoint.");
    } finally {
      setChatBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 px-4 py-3 sticky top-0 z-20">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-orange-600 text-white flex items-center justify-center font-bold shadow-sm">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight flex items-center gap-2">
                Twiggy Genie
                <button
                  type="button"
                  onClick={() => {
                    const mcpUrl = `${window.location.origin}/mcp`;
                    navigator.clipboard?.writeText(mcpUrl).catch(() => {});
                    notify("ok", `MCP Streamable HTTP endpoint: ${mcpUrl}`);
                  }}
                  title="Click to copy live Streamable HTTP MCP URL"
                  className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 cursor-pointer"
                >
                  MCP /mcp Live
                </button>
                {health && (
                  <span
                    className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                      health.gemini_configured
                        ? "bg-blue-50 text-blue-700 border-blue-200"
                        : "bg-amber-50 text-amber-700 border-amber-200"
                    }`}
                  >
                    {health.gemini_configured
                      ? "Gemini Connected"
                      : "Set GEMINI_API_KEY in .env"}
                  </span>
                )}
              </h1>
              <p className="text-xs text-slate-500">
                {health
                  ? `${health.restaurants} Restaurants • ${health.dishes} Dishes • SQLite ACID`
                  : "Initializing SQLite..."}
              </p>
            </div>
          </div>

          {/* Account & Profile Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Switch active user"
              className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white max-w-[300px]"
              value={user?.email || ""}
              onChange={(e) => {
                const email = e.target.value;
                const demo = DEMO_ACCOUNTS.find((a) => a.email === email);
                if (demo) {
                  loginWithCredentials(demo.email, demo.password);
                  return;
                }
                const saved = savedAccounts.find((a) => a.email === email);
                if (saved) {
                  switchToTokenSession(saved);
                }
              }}
            >
              <optgroup label="Demo Accounts">
                {DEMO_ACCOUNTS.map((a) => (
                  <option key={a.email} value={a.email}>
                    {a.label}
                  </option>
                ))}
              </optgroup>
              {(savedAccounts.length > 0 ||
                (user && !DEMO_ACCOUNTS.some((a) => a.email === user.email))) && (
                <optgroup label="Added Accounts">
                  {savedAccounts.map((a) => (
                    <option key={a.email} value={a.email}>
                      {formatAccountLabel(a)}
                    </option>
                  ))}
                  {user &&
                    !DEMO_ACCOUNTS.some((a) => a.email === user.email) &&
                    !savedAccounts.some((a) => a.email === user.email) && (
                      <option value={user.email}>
                        {formatAccountLabel(user)}
                      </option>
                    )}
                </optgroup>
              )}
            </select>

            {user && (
              <button
                onClick={() => setShowProfileEdit((v) => !v)}
                title={`Signed in as ${user.name} (${user.email})`}
                className="text-xs px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 flex items-center gap-1.5 font-medium"
              >
                <UserIcon className="w-3.5 h-3.5 text-orange-600" />
                <span>{user.name}</span>
                <span className="text-slate-400">•</span>
                <span>
                  {user.city} • {user.diet.toUpperCase()}
                  {user.allergens.length > 0 && ` • No ${user.allergens.join(", ")}`}
                </span>
              </button>
            )}

            <button
              onClick={() => {
                setEmailInput("");
                setPasswordInput("");
                setAuthMode((m) => (m === "login" ? "demo" : "login"));
              }}
              className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-medium"
            >
              {authMode === "login" ? "Close Sign In" : "Sign In"}
            </button>

            <button
              onClick={() => {
                setNameInput("");
                setEmailInput("");
                setPasswordInput("");
                setRegAllergens([]);
                setAuthMode((m) => (m === "register" ? "demo" : "register"));
              }}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800"
            >
              {authMode === "register" ? "Close Sign Up" : "New Account"}
            </button>
          </div>
        </div>

        {/* Status banner */}
        {statusNotice && (
          <div
            className={`max-w-[1600px] mx-auto mt-2 px-3 py-1.5 rounded-lg text-xs flex items-center gap-2 ${
              statusNotice.type === "ok"
                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                : "bg-red-50 text-red-800 border border-red-200"
            }`}
          >
            {statusNotice.type === "ok" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{statusNotice.text}</span>
          </div>
        )}

        {/* Register / Sign In / Profile editor drawers */}
        {authMode === "login" && (
          <form
            onSubmit={handleLoginSubmit}
            className="max-w-[1600px] mx-auto mt-3 p-3 bg-slate-100 rounded-xl flex flex-wrap items-center gap-2 text-xs"
          >
            <input
              type="email"
              placeholder="Email"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              className="border rounded px-2.5 py-1.5 bg-white"
              required
            />
            <input
              type="password"
              placeholder="Password"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              className="border rounded px-2.5 py-1.5 bg-white"
              required
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded bg-slate-900 text-white font-medium"
            >
              Sign In
            </button>
          </form>
        )}

        {authMode === "register" && (
          <form
            onSubmit={handleRegister}
            className="max-w-[1600px] mx-auto mt-3 p-3 bg-slate-100 rounded-xl flex flex-wrap items-center gap-2 text-xs"
          >
            <input
              placeholder="Name"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              className="border rounded px-2.5 py-1.5 bg-white"
              required
            />
            <input
              type="email"
              placeholder="Email (e.g. priya@example.com)"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              className="border rounded px-2.5 py-1.5 bg-white"
              required
            />
            <input
              type="password"
              placeholder="Password (min 4 chars)"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              className="border rounded px-2.5 py-1.5 bg-white"
              minLength={4}
              required
            />
            <select
              aria-label="New account city"
              value={regCity}
              onChange={(e) => setRegCity(e.target.value)}
              className="border rounded px-2 py-1.5 bg-white"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              aria-label="New account diet"
              value={regDiet}
              onChange={(e) =>
                setRegDiet(e.target.value as UserProfile["diet"])
              }
              className="border rounded px-2 py-1.5 bg-white"
            >
              <option value="veg">Veg</option>
              <option value="jain">Jain</option>
              <option value="egg">Egg</option>
              <option value="nonveg">Non-Veg</option>
            </select>
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-slate-600 font-medium">Allergens:</span>
              {ALLERGENS.map((a) => {
                const active = regAllergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() =>
                      setRegAllergens((prev) =>
                        prev.includes(a)
                          ? prev.filter((x) => x !== a)
                          : [...prev, a]
                      )
                    }
                    className={`px-2 py-0.5 rounded-full border ${
                      active
                        ? "bg-red-600 text-white border-red-600"
                        : "bg-white text-slate-700 border-slate-300"
                    }`}
                  >
                    {a}
                  </button>
                );
              })}
            </div>
            <button
              type="submit"
              className="px-3 py-1.5 rounded bg-orange-600 text-white font-medium"
            >
              Create Account
            </button>
          </form>
        )}

        {showProfileEdit && user && (
          <div className="max-w-[1600px] mx-auto mt-3 p-3 bg-orange-50/70 border border-orange-200 rounded-xl flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-1.5">
              <span className="font-semibold">City:</span>
              <select
                value={user.city}
                onChange={(e) => handleProfileSave({ city: e.target.value })}
                className="border rounded px-2 py-1 bg-white"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span className="font-semibold">Diet:</span>
              <select
                value={user.diet}
                onChange={(e) =>
                  handleProfileSave({ diet: e.target.value as UserProfile["diet"] })
                }
                className="border rounded px-2 py-1 bg-white"
              >
                <option value="veg">Veg</option>
                <option value="jain">Jain</option>
                <option value="egg">Egg</option>
                <option value="nonveg">Non-Veg</option>
              </select>
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold">Allergens:</span>
              {ALLERGENS.map((a) => {
                const active = user.allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => {
                      const next = active
                        ? user.allergens.filter((x) => x !== a)
                        : [...user.allergens, a];
                      handleProfileSave({ allergens: next });
                    }}
                    className={`px-2 py-0.5 rounded-full border ${
                      active
                        ? "bg-red-600 text-white border-red-600"
                        : "bg-white text-slate-700 border-slate-300"
                    }`}
                  >
                    {a}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </header>

      {/* Main 3-Column Workspace */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Column 1: Restaurant & Menu Catalog */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl flex flex-col h-[calc(100vh-140px)] overflow-hidden shadow-xs">
          <div className="p-3 border-b border-slate-100 space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold flex items-center gap-1.5">
                <Store className="w-4 h-4 text-orange-600" />
                {selectedRestaurant ? selectedRestaurant.name : `Restaurants in ${user?.city || "City"}`}
              </h2>
              {selectedRestaurant && (
                <button
                  onClick={() => {
                    setSelectedRestaurant(null);
                    setMenuDishes([]);
                  }}
                  className="text-xs text-orange-600 hover:underline font-medium"
                >
                  ← All Restaurants
                </button>
              )}
            </div>

            {!selectedRestaurant && (
              <div className="flex gap-2">
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search restaurant or cuisine..."
                  className="flex-1 text-xs border border-slate-300 rounded-lg px-2.5 py-1.5"
                />
                <select
                  value={cuisineFilter}
                  onChange={(e) => setCuisineFilter(e.target.value)}
                  className="text-xs border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
                >
                  <option value="">All Cuisines</option>
                  {["South Indian", "North Indian", "Chinese", "Biryani", "Street Food", "Healthy", "Desserts", "Seafood"].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1 text-[11px] text-slate-600">
                  <input
                    type="checkbox"
                    checked={showClosed}
                    onChange={(e) => setShowClosed(e.target.checked)}
                  />
                  Closed
                </label>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {!selectedRestaurant ? (
              restaurants.map((r) => (
                <button
                  key={r.id}
                  onClick={() => openMenu(r)}
                  className="w-full text-left p-3 rounded-xl border border-slate-200 hover:border-orange-300 hover:bg-orange-50/30 transition flex justify-between items-start gap-2"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm">{r.name}</span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        {r.id}
                      </span>
                      {!r.is_open && (
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-semibold">
                          CLOSED
                        </span>
                      )}
                      {r.injection_filtered && (
                        <span
                          title="Prompt injection stripped by backend sanitizer"
                          className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 inline-flex items-center gap-0.5"
                        >
                          <ShieldCheck className="w-3 h-3" /> Sanitized
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      {r.cuisine} • ★ {r.rating} • {r.open_hours}
                      {r.distance_km !== undefined && ` • ${r.distance_km} km`}
                    </p>
                    <p className="text-xs text-slate-600 line-clamp-2">{r.description}</p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                </button>
              ))
            ) : (
              <>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{selectedRestaurant.cuisine} • ★ {selectedRestaurant.rating}</span>
                    <span
                      className={`px-2 py-0.5 rounded font-semibold ${
                        selectedRestaurant.is_open
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-red-100 text-red-700"
                      }`}
                    >
                      {selectedRestaurant.is_open ? "OPEN" : "CLOSED"}
                    </span>
                  </div>
                  <p className="text-slate-600">{selectedRestaurant.description}</p>
                  {menuFilteredCount > 0 && (
                    <p className="text-amber-700 font-medium">
                      {menuFilteredCount} dish(es) flagged unsafe for your {user?.diet} / allergen profile.
                    </p>
                  )}
                </div>

                {menuDishes.map((d) => (
                  <div
                    key={d.id}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                      d.safe
                        ? "border-slate-200 bg-white"
                        : "border-red-200 bg-red-50/40 opacity-75"
                    }`}
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`w-2.5 h-2.5 rounded-full inline-block ${
                            d.veg_type === "veg"
                              ? "bg-emerald-600"
                              : d.veg_type === "egg"
                              ? "bg-amber-500"
                              : "bg-red-600"
                          }`}
                        />
                        <span className="text-xs font-semibold">{d.name}</span>
                        <span className="text-[10px] text-slate-400">{d.id}</span>
                        {d.jain_friendly && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Jain
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500">
                        ₹{d.price} • Spice {d.spice_level}/5 • ETA {d.eta_minutes}m
                        {d.allergens.length > 0 && ` • Allergens: ${d.allergens.join(", ")}`}
                      </p>
                      {!d.safe && (
                        <p className="text-[11px] text-red-700 font-medium">
                          Blocked: {d.safety_reasons.join("; ")}
                        </p>
                      )}
                    </div>

                    <button
                      disabled={!selectedRestaurant.is_open || !d.safe}
                      onClick={() => mutateCart(d.id, 1, "add")}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-orange-600 text-white hover:bg-orange-700 disabled:bg-slate-200 disabled:text-slate-400 shrink-0"
                    >
                      + Add
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        </section>

        {/* Column 2: Genie AI Chat */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl flex flex-col h-[calc(100vh-140px)] overflow-hidden shadow-xs">
          <div className="p-3 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-orange-600" />
              <h2 className="text-sm font-semibold">Genie AI Assistant</h2>
              <span className="text-[11px] text-slate-400">
                Gemini + 8 MCP Tools
              </span>
            </div>
            <button
              onClick={() => {
                setSessionId("");
                setMessages([]);
              }}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              New Chat
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-slate-50/50">
            {messages.length === 0 && (
              <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-3">
                <p className="text-xs text-slate-600">
                  Ask Genie to discover food, modify your cart across turns, check allergens, preview orders, or track deliveries. Try one of the evaluation prompts:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      onClick={() => sendChatMessage(q)}
                      className="text-left text-[11px] px-2.5 py-1.5 rounded-lg bg-orange-50 hover:bg-orange-100 text-orange-900 border border-orange-200 transition"
                    >
                      “{q}”
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${
                  m.role === "user" ? "justify-end" : "justify-start"
                }`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 ${
                    m.role === "user"
                      ? "bg-orange-600 text-white"
                      : "bg-white border border-slate-200 text-slate-800 shadow-2xs"
                  }`}
                >
                  {m.tool_calls && m.tool_calls.length > 0 && (
                    <div className="flex flex-wrap gap-1 pb-1 border-b border-slate-100">
                      {m.tool_calls.map((tc, idx) => (
                        <span
                          key={idx}
                          className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
                            tc.ok
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-amber-50 text-amber-800 border border-amber-200"
                          }`}
                        >
                          {tc.name}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="whitespace-pre-wrap leading-relaxed">
                    {m.content}
                  </div>
                </div>
              </div>
            ))}

            {chatBusy && (
              <div className="text-xs text-slate-500 flex items-center gap-2 px-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-orange-600" />
                Genie is checking restaurants & policies via MCP...
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendChatMessage();
            }}
            className="p-3 border-t border-slate-200 bg-white flex gap-2"
          >
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask Genie (e.g. 'spicy veg under 300 in 30 mins', 'make it two')..."
              className="flex-1 text-xs border border-slate-300 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500"
              disabled={chatBusy}
            />
            <button
              type="submit"
              disabled={chatBusy || !chatInput.trim()}
              className="px-4 py-2 rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700 disabled:opacity-50 flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          </form>
        </section>

        {/* Column 3: Cart, Preview & Live Order Lifecycle */}
        <section className="lg:col-span-3 flex flex-col gap-4 h-[calc(100vh-140px)] overflow-y-auto">
          {/* Cart & Checkout Box */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold flex items-center gap-1.5">
                <ShoppingBag className="w-4 h-4 text-orange-600" />
                Cart {cart?.item_count ? `(${cart.item_count})` : ""}
              </h2>
              {cart && cart.items.length > 0 && (
                <button
                  onClick={handleClearCart}
                  className="text-[11px] text-red-600 hover:underline flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" /> Clear
                </button>
              )}
            </div>

            {!cart || cart.items.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                Cart is empty. Add items from the menu or ask Genie.
              </p>
            ) : (
              <div className="space-y-2.5 text-xs">
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="font-semibold">{cart.restaurant?.name}</div>
                  {cart.eta && (
                    <div className="text-[11px] text-slate-600 flex items-center gap-1 mt-0.5">
                      <Clock className="w-3 h-3 text-orange-600" />
                      ETA {cart.eta.eta_minutes}m ({cart.eta.prep_minutes}m prep +{" "}
                      {cart.eta.travel_minutes}m travel • {cart.eta.distance_km} km)
                    </div>
                  )}
                  <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                    <MapPin className="w-3 h-3" />
                    {cart.delivery_address}
                  </div>
                </div>

                {cart.items.map((item) => (
                  <div
                    key={item.dish_id}
                    className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2"
                  >
                    <div>
                      <div className="font-medium">{item.name}</div>
                      <div className="text-[11px] text-slate-500">
                        ₹{item.unit_price} × {item.quantity} = ₹{item.line_total}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() =>
                          mutateCart(item.dish_id, item.quantity - 1, "set")
                        }
                        className="p-1 rounded border border-slate-300 hover:bg-slate-100"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-5 text-center font-semibold">
                        {item.quantity}
                      </span>
                      <button
                        onClick={() => mutateCart(item.dish_id, 1, "add")}
                        className="p-1 rounded border border-slate-300 hover:bg-slate-100"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}

                <div className="flex justify-between font-bold text-sm pt-1">
                  <span>Total</span>
                  <span>₹{cart.pricing.total_amount}</span>
                </div>

                {!preview ? (
                  <button
                    onClick={handlePreviewOrder}
                    className="w-full py-2 rounded-xl bg-slate-900 text-white font-semibold hover:bg-slate-800"
                  >
                    Preview Order & Get Confirmation ID
                  </button>
                ) : (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                    <div className="flex items-center justify-between font-semibold text-amber-900">
                      <span>Ready to Confirm</span>
                      <span className="font-mono text-[10px]">
                        {preview.confirmation_id}
                      </span>
                    </div>
                    {preview.warnings.map((w, i) => (
                      <p key={i} className="text-[11px] text-amber-800 flex gap-1">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{w}</span>
                      </p>
                    ))}
                    {preview.requires_high_value_confirm && (
                      <label className="flex items-start gap-1.5 text-[11px] font-medium text-red-800 bg-red-50 p-2 rounded border border-red-200">
                        <input
                          type="checkbox"
                          checked={highValueAck}
                          onChange={(e) => setHighValueAck(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span>
                          Additional confirmation required: confirm high-value order
                          above ₹2,000 (₹{preview.pricing.total_amount}).
                        </span>
                      </label>
                    )}
                    <button
                      onClick={handlePlaceOrder}
                      className="w-full py-2 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
                    >
                      Place Order (₹{preview.pricing.total_amount})
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Orders & Lifecycle Simulator */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-3 shadow-xs flex-1">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-orange-600" />
                Orders ({orders.length})
              </h2>
              <button
                onClick={loadOrders}
                className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" /> Refresh
              </button>
            </div>

            {orders.length === 0 ? (
              <p className="text-xs text-slate-500">No orders placed yet.</p>
            ) : (
              <div className="space-y-3">
                {orders.map((ord) => (
                  <div
                    key={ord.id}
                    className="p-2.5 rounded-xl border border-slate-200 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold">{ord.id}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          ord.status === "DELIVERED"
                            ? "bg-emerald-100 text-emerald-800"
                            : ord.status === "CANCELLED"
                            ? "bg-red-100 text-red-800"
                            : "bg-blue-100 text-blue-800"
                        }`}
                      >
                        {ord.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      <Utensils className="w-3 h-3 inline mr-1" />
                      {ord.restaurant_name} • ₹{ord.pricing.total_amount} • ETA{" "}
                      {ord.eta_minutes}m
                    </div>

                    <div className="space-y-1 border-l-2 border-slate-200 pl-2">
                      {ord.events.map((ev, i) => (
                        <div key={i} className="text-[10px] text-slate-600">
                          <span className="font-semibold text-slate-800">
                            {ev.status}:
                          </span>{" "}
                          {ev.message}
                        </div>
                      ))}
                    </div>

                    {ord.status !== "DELIVERED" && ord.status !== "CANCELLED" && (
                      <div className="flex gap-1.5 pt-1">
                        <button
                          onClick={() => handleAdvanceOrder(ord.id)}
                          className="flex-1 py-1 px-2 rounded bg-slate-100 hover:bg-slate-200 text-[11px] font-medium"
                        >
                          Simulate Next Stage
                        </button>
                        {(ord.status === "PLACED" ||
                          ord.status === "CONFIRMED" ||
                          ord.status === "PREPARING") && (
                          <button
                            onClick={() => handleCancelOrder(ord.id)}
                            className="py-1 px-2 rounded bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-medium inline-flex items-center gap-1"
                          >
                            <XCircle className="w-3 h-3" /> Cancel
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
