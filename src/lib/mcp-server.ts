import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  addToCart,
  cancelOrder,
  CommerceError,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "./commerce";
import type { UserProfile } from "./types";

function okTool(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function errTool(err: unknown) {
  if (err instanceof CommerceError) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              ok: false,
              code: err.code,
              status: err.status,
              error: err.message,
              ...(err.details ? { details: err.details } : {}),
            },
            null,
            2
          ),
        },
      ],
    };
  }
  const message = err instanceof Error ? err.message : "Tool execution failed";
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ ok: false, code: "INTERNAL_ERROR", error: message }),
      },
    ],
  };
}

export function createTwiggyMcpServer(user: UserProfile): McpServer {
  const server = new McpServer({
    name: "twiggy-genie-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      description:
        "Search restaurants by city, cuisine, name, or dish constraints (price, ETA, spice). Automatically respects user's dietary/allergen profile when computing matching safe dishes and distance-based ETA.",
      inputSchema: {
        city: z
          .string()
          .optional()
          .describe("City name (defaults to user profile city)"),
        query: z
          .string()
          .optional()
          .describe("Restaurant name, cuisine, or ID search term"),
        cuisine: z
          .string()
          .optional()
          .describe("Cuisine filter e.g. South Indian, North Indian, Chinese, Biryani, Desserts, Healthy, Street Food, Seafood"),
        open_only: z
          .boolean()
          .optional()
          .describe("If true (default), prefer open restaurants"),
        dish_query: z
          .string()
          .optional()
          .describe("Filter restaurants having safe dishes matching this name"),
        max_price: z
          .number()
          .optional()
          .describe("Maximum safe dish price in INR"),
        max_eta_minutes: z
          .number()
          .optional()
          .describe("Maximum delivery ETA in minutes (prep + distance travel)"),
        min_spice: z
          .number()
          .optional()
          .describe("Minimum spice level 0-5"),
        max_spice: z
          .number()
          .optional()
          .describe("Maximum spice level 0-5"),
        limit: z
          .number()
          .optional()
          .describe("Max restaurants to return (1-50)"),
      },
    },
    async (args) => {
      try {
        return okTool(searchRestaurants(args, user));
      } catch (err) {
        return errTool(err);
      }
    }
  );

  server.registerTool(
    "get_menu",
    {
      description:
        "Get menu dishes for a restaurant by ID (e.g. R001), filtered for the authenticated user's diet and allergens, with distance-based delivery ETA per dish.",
      inputSchema: {
        restaurant_id: z.string().describe("Restaurant ID (e.g. R001)"),
        query: z.string().optional().describe("Optional dish name search"),
        max_price: z.number().optional().describe("Maximum dish price in INR"),
        min_spice: z.number().optional().describe("Minimum spice level 0-5"),
        max_spice: z.number().optional().describe("Maximum spice level 0-5"),
        include_unsafe: z
          .boolean()
          .optional()
          .describe("If true, also include incompatible/allergen dishes flagged safe=false"),
      },
    },
    async (args) => {
      try {
        return okTool(getMenu(args, user));
      } catch (err) {
        return errTool(err);
      }
    }
  );

  server.registerTool(
    "add_to_cart",
    {
      description:
        "Add, set quantity, or remove a dish in the user's cart. Enforces open-restaurant checks and backend diet/allergen validation.",
      inputSchema: {
        dish_id: z.string().describe("Dish ID (e.g. D0001)"),
        quantity: z
          .number()
          .int()
          .min(0)
          .max(50)
          .optional()
          .describe("Quantity (default 1; 0 with action='set'/'remove' removes item)"),
        action: z
          .enum(["add", "set", "remove"])
          .optional()
          .describe("Cart mutation mode: add (default), set exact quantity, or remove"),
        clear_existing: z
          .boolean()
          .optional()
          .describe("If true, clear existing cart from a different restaurant"),
        delivery_address: z
          .string()
          .optional()
          .describe("Optional user-supplied delivery address override"),
      },
    },
    async (args) => {
      try {
        return okTool(addToCart(user, args));
      } catch (err) {
        return errTool(err);
      }
    }
  );

  server.registerTool(
    "view_cart",
    {
      description:
        "View the authenticated user's current cart, item breakdown, ETA, delivery address, and pricing.",
      inputSchema: {},
    },
    async () => {
      try {
        return okTool(viewCart(user));
      } catch (err) {
        return errTool(err);
      }
    }
  );

  server.registerTool(
    "preview_order",
    {
      description:
        "Verify cart, compute final pricing and ETA, check diet/allergens and open status, and mint an atomic, expiring, single-use confirmation_id required by place_order.",
      inputSchema: {
        delivery_address: z
          .string()
          .optional()
          .describe("Optional user-specified delivery address"),
      },
    },
    async (args) => {
      try {
        return okTool(previewOrder(user, args));
      } catch (err) {
        return errTool(err);
      }
    }
  );

  server.registerTool(
    "place_order",
    {
      description:
        "Place an order using a valid single-use confirmation_id from preview_order. Verifies cart integrity, open restaurant status, diet/allergens, and requires confirm_high_value=true when total exceeds ₹2,000.",
      inputSchema: {
        confirmation_id: z
          .string()
          .describe("Single-use confirmation_id returned by preview_order"),
        confirm_high_value: z
          .boolean()
          .optional()
          .describe("Required true when order total exceeds ₹2,000 after second user confirmation"),
      },
    },
    async (args) => {
      try {
        return okTool(placeOrder(user, args));
      } catch (err) {
        return errTool(err);
      }
    }
  );

  server.registerTool(
    "track_order",
    {
      description:
        "Track live order status and lifecycle timeline events (PLACED -> CONFIRMED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED / CANCELLED).",
      inputSchema: {
        order_id: z
          .string()
          .optional()
          .describe("Order ID (if omitted, tracks the user's most recent order)"),
      },
    },
    async (args) => {
      try {
        return okTool(trackOrder(user, args));
      } catch (err) {
        return errTool(err);
      }
    }
  );

  server.registerTool(
    "cancel_order",
    {
      description:
        "Cancel an order if it has not yet gone OUT_FOR_DELIVERY or DELIVERED.",
      inputSchema: {
        order_id: z.string().describe("Order ID to cancel"),
        reason: z.string().optional().describe("Optional cancellation reason"),
      },
    },
    async (args) => {
      try {
        return okTool(cancelOrder(user, args));
      } catch (err) {
        return errTool(err);
      }
    }
  );

  return server;
}
