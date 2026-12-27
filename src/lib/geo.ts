export interface CityCenter {
  city: string;
  lat: number;
  lng: number;
  defaultAddress: string;
}

export const CITY_CENTERS: Record<string, CityCenter> = {
  Bengaluru: {
    city: "Bengaluru",
    lat: 12.96801,
    lng: 77.5871,
    defaultAddress: "MG Road, Bengaluru 560001",
  },
  Mumbai: {
    city: "Mumbai",
    lat: 19.05897,
    lng: 72.87822,
    defaultAddress: "Bandra Kurla Complex, Mumbai 400051",
  },
  Delhi: {
    city: "Delhi",
    lat: 28.62248,
    lng: 77.21457,
    defaultAddress: "Connaught Place, New Delhi 110001",
  },
  Hyderabad: {
    city: "Hyderabad",
    lat: 17.38923,
    lng: 78.48036,
    defaultAddress: "Banjara Hills, Hyderabad 500034",
  },
  Pune: {
    city: "Pune",
    lat: 18.51159,
    lng: 73.87447,
    defaultAddress: "Koregaon Park, Pune 411001",
  },
  Chennai: {
    city: "Chennai",
    lat: 13.06893,
    lng: 80.27467,
    defaultAddress: "T. Nagar, Chennai 600017",
  },
};

export function normalizeCity(city?: string | null): string {
  if (!city) return "Bengaluru";
  const trimmed = city.trim();
  const match = Object.keys(CITY_CENTERS).find(
    (c) => c.toLowerCase() === trimmed.toLowerCase()
  );
  if (match) return match;
  if (trimmed.toLowerCase() === "bangalore") return "Bengaluru";
  return trimmed;
}

export function getCityDefaults(city?: string | null): CityCenter {
  const normalized = normalizeCity(city);
  return (
    CITY_CENTERS[normalized] ?? {
      city: normalized,
      lat: 12.96801,
      lng: 77.5871,
      defaultAddress: `Central ${normalized}`,
    }
  );
}

/**
 * Haversine great-circle distance in kilometers.
 */
export function calculateDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius km
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Travel time model: ~30 km/h urban two-wheeler courier speed (2 min/km) + 2 min pickup/handoff.
 * Minimum 4 minutes for very close orders.
 */
export function calculateTravelMinutes(distanceKm: number): number {
  return Math.max(4, Math.round(distanceKm * 2 + 2));
}

export function calculateEtaBreakdown(input: {
  restaurantLat: number;
  restaurantLng: number;
  userLat: number;
  userLng: number;
  prepMinutes: number;
}) {
  const distance_km = calculateDistanceKm(
    input.restaurantLat,
    input.restaurantLng,
    input.userLat,
    input.userLng
  );
  const travel_minutes = calculateTravelMinutes(distance_km);
  const prep_minutes = Math.max(0, Math.round(input.prepMinutes));
  return {
    distance_km,
    travel_minutes,
    prep_minutes,
    eta_minutes: prep_minutes + travel_minutes,
  };
}
