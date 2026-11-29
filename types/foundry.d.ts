/**
 * Minimal Foundry configuration augmentations for Chat Lens.
 * Core Foundry globals and types are provided by `fvtt-types`.
 */

import type { ChatLensModel, LensState } from "./chat-lens.d.ts";

declare module "fvtt-types/configuration" {
  interface ModuleConfig {
    "chat-lens": {
      api?: {
        model: () => ChatLensModel;
        state: LensState;
        update: (change: (state: LensState) => void) => void;
      };
    };
    "rule-lens": {
      api?: {
        open?: (payload: Record<string, string>) => unknown;
      };
    };
    "event-trace": {
      api?: {
        open?: (payload: Record<string, string>) => unknown;
      };
    };
    "runtime-monitor": {
      api?: {
        open?: (payload: Record<string, string>) => unknown;
      };
    };
  }
}
