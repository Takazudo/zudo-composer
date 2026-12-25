import { computed, signal, type Child, type ReadonlySignal } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { memo } from "../../components/reactive";
import { Rebuild } from "../../components/rebuild";
import { fileTypeLabel, isAssetImage } from "./assets-format";
import "./file-thumb.css";

export interface FileThumbProps {
  /** Its `url` is where this browser reads it, empty when it cannot. */
  file: ReadonlySignal<{ readonly name: string; readonly mimeType: string; readonly url: string }>;
  /** Loads at once instead of when it scrolls into view. */
  eager?: boolean;
  onDecoded?: (image: HTMLImageElement) => void;
}

/** The picture itself, or a sheet of paper and the type where there is none to show. */
export function FileThumb({ file, eager = false, onDecoded }: FileThumbProps): Child {
  const failed = signal("");
  const source = memo(() => (isAssetImage(file.value) && file.value.url !== failed.value ? file.value.url : ""));
  return (
    <Rebuild value={source}>{(url) => (url
      ? <img src={url} alt="" loading={eager ? undefined : "lazy"} on:load={(event) => onDecoded?.(event.currentTarget)} on:error={() => { failed.value = url; }} />
      : <span class="cms-file-symbol"><LineIcon name="file-text" size={32} /><b>{computed(() => fileTypeLabel(file.value.mimeType, file.value.name))}</b></span>
    )}</Rebuild>
  );
}
