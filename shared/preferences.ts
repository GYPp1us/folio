import type { DownstreamMode, ReviewMode } from "./types.ts";

export const optionalRules = {
  EMAIL: "电子邮箱",
  PHONE: "电话号码",
  ID: "身份证号",
  PERSON: "姓名",
  ADDRESS: "住址",
  IP: "内网 IP",
};
export type PrivacyOptions = {
  disabledRules: (keyof typeof optionalRules)[];
  sensitiveWords: string[];
  allowedWords: string[];
};
export type Preferences = PrivacyOptions & {
  theme: "dark" | "light";
  typography: "compact" | "standard" | "large";
  font: "sans" | "serif" | "mono";
  locale: "zh-CN" | "en-US";
  wallpaper: string;
  view: "zh" | "both" | "original";
  reviewMode: ReviewMode;
  downstreamMode: DownstreamMode;
};
export const defaultPreferences: Preferences = {
  theme: "dark",
  typography: "standard",
  font: "sans",
  locale: "zh-CN",
  wallpaper: "bundled",
  view: "both",
  reviewMode: "automatic",
  downstreamMode: "messages",
  disabledRules: [],
  sensitiveWords: [],
  allowedWords: [],
};
