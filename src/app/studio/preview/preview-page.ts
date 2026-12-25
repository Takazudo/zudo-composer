import type { Child, Signal } from "@takazudo/zfb/zudo-react";
import type { ProductionProviderIntegration } from "../../provider-integration";
import type { SiteIndex } from "../site-index";
import type { PreviewDevice, PreviewVersion, StudioState } from "../studio-state";

/** The page on screen. A new one arrives each time its document has changed. */
export interface PreviewPage {
  readonly document: Document;
  readonly pathname: string;
  readonly version: PreviewVersion;
  /** The site the document was drawn from. */
  readonly index: SiteIndex;
}

/** Shows the open page in a same-origin frame and reports each document that reached the screen. */
export interface PreviewFrameProps {
  readonly studio: StudioState;
  readonly integration: ProductionProviderIntegration;
  readonly shown: Signal<PreviewPage | null>;
}

export type PreviewFrame = (props: PreviewFrameProps) => Child;

export interface PreviewFit {
  /** Width of the page itself. */
  readonly target: number;
  readonly scale: number;
  /** Size of the page as drawn on the stage. */
  readonly width: number;
  readonly height: number;
}

const DEVICE_WIDTHS: Readonly<Partial<Record<PreviewDevice, number>>> = { phone: 390, tablet: 820 };
/** Beside the lists a desktop page keeps a desktop layout and shrinks instead. */
const DESKTOP_WIDTH = 1152;
const NARROWEST = 320;

export function fitPreview(stage: { readonly width: number; readonly height: number }, device: PreviewDevice, full: boolean): PreviewFit {
  const target = DEVICE_WIDTHS[device] ?? Math.max(full ? NARROWEST : DESKTOP_WIDTH, stage.width);
  const scale = stage.width ? Math.min(1, stage.width / target) : 1;
  return { target, scale, width: Math.round(target * scale), height: stage.height };
}
