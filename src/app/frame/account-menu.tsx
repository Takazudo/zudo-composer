import type { Child, Ref } from "@takazudo/zfb/zudo-react";
import { LineIcon } from "../../components/icons/line-icon";
import { createMenu, Menu, MenuItem } from "../../components/overlay";
import type { AccountLink } from "../provider-integration";

/** Leaves the editor for one of the host's own pages. */
export function followAccountLink({ href, method = "get" }: AccountLink): void {
  if (method === "get") { window.location.assign(href); return; }
  const form = document.createElement("form");
  form.method = method;
  form.action = href;
  form.hidden = true;
  document.body.append(form);
  form.submit();
}

/** What the host offers the person signed in, behind one button of the bar. */
export function AccountMenu({ links }: { links: readonly AccountLink[] }): Child {
  const trigger: Ref<HTMLButtonElement> = { current: null };
  const menu = createMenu(trigger, { align: "end" });
  return <>
    <button ref={trigger} type="button" class="cms-icon-btn cms-bar__account" aria-label="Account" title="Account" {...menu.triggerProps}><LineIcon name="circle-user-round" size={17} /></button>
    <Menu controller={menu} label="Account">
      {links.map((link) => link.method === "post"
        ? <MenuItem key={link.href} onSelect={() => followAccountLink(link)}>{link.label}</MenuItem>
        : <MenuItem key={link.href} href={link.href}>{link.label}</MenuItem>)}
    </Menu>
  </>;
}
