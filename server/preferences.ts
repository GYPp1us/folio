import { z } from "zod";
import { optionalRules } from "../shared/preferences.ts";

const words = z
  .array(z.string().trim().min(1).max(128))
  .max(100)
  .transform((values) => [...new Set(values)]);
export const privacySchema = z.object({
  disabledRules: z
    .array(
      z.enum(
        Object.keys(optionalRules) as [
          keyof typeof optionalRules,
          ...(keyof typeof optionalRules)[],
        ],
      ),
    )
    .max(Object.keys(optionalRules).length)
    .optional(),
  sensitiveWords: words.optional(),
  allowedWords: words.optional(),
});
export const preferencesSchema = privacySchema
  .extend({
    theme: z.enum(["dark", "light"]).optional(),
    typography: z.enum(["compact", "standard", "large"]).optional(),
    font: z.enum(["sans", "serif", "mono"]).optional(),
    locale: z.enum(["zh-CN", "en-US"]).optional(),
    wallpaper: z
      .string()
      .max(170000)
      .regex(
        /^(?:bundled|none|data:image\/webp;base64,UklGR[A-Za-z0-9+/]+={0,2})$/,
      )
      .optional(),
    view: z.enum(["zh", "both", "original"]).optional(),
    reviewMode: z.enum(["automatic", "manual", "direct"]).optional(),
    downstreamMode: z.enum(["all", "messages", "manual"]).optional(),
    retentionDays: z.number().int().min(1).max(730).optional(),
  })
  .strict();
