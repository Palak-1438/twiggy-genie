export type DietType = "veg" | "egg" | "nonveg" | "jain";

export type AllergenType =
  | "gluten"
  | "tree_nut"
  | "peanut"
  | "soy"
  | "dairy"
  | "egg"
  | "shellfish";

export type OrderStatus =
  | "PLACED"
  | "CONFIRMED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  diet: DietType;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  budget: number | null;
  is_eval: boolean;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface SanitizedRestaurant extends Restaurant {
  injection_filtered: boolean;
  distance_km?: number;
  travel_minutes?: number;
  estimated_eta_minutes?: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DishWithSafety extends Dish {
  diet_compatible: boolean;
  allergen_safe: boolean;
  safe: boolean;
  safety_reasons: string[];
  eta_minutes?: number;
}

export interface CartItemDetail {
  dish_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface CartPricing {
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total_amount: number;
}

export interface CartView {
  user_id: string;
  restaurant: SanitizedRestaurant | null;
  items: CartItemDetail[];
  item_count: number;
  pricing: CartPricing;
  eta: {
    prep_minutes: number;
    travel_minutes: number;
    distance_km: number;
    eta_minutes: number;
  } | null;
  delivery_address: string;
  delivery_lat: number;
  delivery_lng: number;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  updated_at: string;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  single_use: true;
  cart_hash: string;
  restaurant: SanitizedRestaurant;
  items: CartItemDetail[];
  pricing: CartPricing;
  eta: {
    prep_minutes: number;
    travel_minutes: number;
    distance_km: number;
    eta_minutes: number;
  };
  delivery_address: string;
  delivery_lat: number;
  delivery_lng: number;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  warnings: string[];
}

export interface OrderEvent {
  status: OrderStatus;
  message: string;
  timestamp: string;
}

export interface OrderRecord {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  confirmation_id: string;
  status: OrderStatus;
  items: CartItemDetail[];
  pricing: CartPricing;
  eta_minutes: number;
  prep_minutes: number;
  travel_minutes: number;
  distance_km: number;
  delivery_address: string;
  delivery_lat: number;
  delivery_lng: number;
  payment_status: string;
  placed_at: string;
  updated_at: string;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  events: OrderEvent[];
}

export interface ChatTurnMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  tool_calls?: Array<{
    name: string;
    args: Record<string, unknown>;
    ok: boolean;
  }>;
  preview?: OrderPreview | null;
  cart?: CartView | null;
  order?: OrderRecord | null;
}
