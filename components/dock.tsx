"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { Camera, Designtools, Envelope, Folder, House, User } from "reicon-react";
import { useSound } from "@web-kits/audio/react";

import { click } from "@/audio/core";
import { siteConfig } from "@/config";
import {
  LENIS_DURATION,
  getLenisInstance,
  isLenisScrollLocked,
  lenisEasing,
} from "@/components/lenis-store";
import { LiquidGlass } from "@/components/shuding-liquid-glass";

// Liquid Glass, redesigned: the shared LiquidGlass wrapper
// (components/shuding-liquid-glass.tsx, from shuding's MIT
// shader — see that file for the full story). Redesign vs the
// old pill: bigger and bolder — 48px icon buttons (was 44px),
// 10px padding, wider gaps — with shuding's own shadow, a
// mouse-following specular shine, and a stronger active bubble
// (foreground/15 + faint ring, was /10 with no ring).
// Behaviour is unchanged: scroll-spy active, Lenis smooth
// clicks, 120px slide-in, and tooltips rendered outside the
// glass (its overflow:hidden would clip them), positioned from
// the hovered icon's bounding rect.

// Bottom dock, site-wide (rendered from the root layout).
//
// - Reicons only, Filled weight like the rest of the site, each
//   icon matching its destination: House = home, User = About,
//   Designtools = Tools, Folder = Projects, Camera = Photography,
//   Envelope = Contact (email).
// - Smooth edges, minimal outline: a fully rounded pill with a
//   soft shadow and only a faint foreground/10 border — no thick
//   outline, and the icon buttons themselves have no border.
// - Hover: the icon scales up and lifts slightly, in the site's
//   slow easing; a tooltip slides up above the icon.
// - Not instant: the dock is hidden on load and only slides in
//   from the bottom once the page has been scrolled past 120px.
//   Scrolling back to the top slides it back out again. The
//   slide uses the site's 1.4s easing so it glides, not snaps.
//
// - Clicks shift smoothly, through Lenis: a plain Next Link to
//   "/#about" used to jump instantly (or not move at all) because
//   Lenis owns the scroll and the browser's anchor jump fights
//   it — there was no smooth shift on click at all. So section
//   and Home clicks here never use the Link's default anchor
//   behaviour: they call lenis.scrollTo() directly (same 1.4s
//   easing as wheel scrolling), falling back to native smooth
//   scrolling when Lenis is off (reduced motion skips Lenis, so
//   those users get an instant jump instead). Cross-page section
//   clicks (e.g. About from /photography) navigate with
//   scroll:false and scroll smoothly once the home page renders,
//   via the pending target below.
//
// - Active highlight follows the scroll (scroll-spy), not just
//   the pathname: it used to be pathname-only, so on the home
//   page Home stayed highlighted even when the page was at
//   Projects (URL #projects, Projects at the top, dock still
//   grey on Home — exactly the user's screenshot). Now the
//   active icon is the last dock section whose top has passed
//   150px from the viewport top, in home-page order
//   (home, about, tools, projects); later sections with no dock
//   item (GitHub Activity, AI Usage) keep the last dock section
//   active, and Contact (a mailto link, not a section) is never
//   the active icon.

type DockItem = {
  label: string;
  href: string;
  icon: React.ReactNode;
  external?: boolean;
};

const ITEMS: DockItem[] = [
  { label: "Home", href: "/", icon: <House size={22} weight="Filled" /> },
  {
    label: "About",
    href: "/#about",
    icon: <User size={22} weight="Filled" />,
  },
  {
    label: "Tools",
    href: "/#tools",
    icon: <Designtools size={22} weight="Filled" />,
  },
  {
    label: "Projects",
    href: "/#projects",
    icon: <Folder size={22} weight="Filled" />,
  },
  {
    label: "Photography",
    href: "/photography",
    icon: <Camera size={22} weight="Filled" />,
  },
  {
    label: "Contact",
    href: `mailto:${siteConfig.email}`,
    icon: <Envelope size={22} weight="Filled" />,
    external: true,
  },
];

const SCROLL_THRESHOLD = 120;

// Dock sections in page order, for the scroll-spy below.
const SECTION_IDS = ["about", "tools", "projects"] as const;
type ActiveId = "home" | "photography" | (typeof SECTION_IDS)[number];
const SPY_OFFSET = 150;

function computeActiveId(): ActiveId {
  if (window.location.pathname === "/photography") return "photography";
  let current: ActiveId = "home";
  for (const id of SECTION_IDS) {
    const el = document.getElementById(id);
    if (el && el.getBoundingClientRect().top <= SPY_OFFSET) {
      current = id;
    }
  }
  return current;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function smoothToElement(id: string): boolean {
  const el = document.getElementById(id);
  if (!el) return false;
  if (prefersReducedMotion()) {
    el.scrollIntoView();
    return true;
  }
  const lenis = getLenisInstance();
  if (lenis) {
    lenis.scrollTo(el, { duration: LENIS_DURATION, easing: lenisEasing });
  } else {
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  return true;
}

function smoothToTop(): void {
  if (prefersReducedMotion()) {
    window.scrollTo(0, 0);
    return;
  }
  const lenis = getLenisInstance();
  if (lenis) {
    lenis.scrollTo(0, { duration: LENIS_DURATION, easing: lenisEasing });
  } else {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

export function Dock() {
  const pathname = usePathname();
  const router = useRouter();
  // Same sound as the theme toggle: click from the Core pack.
  // The Dock lives inside the SoundProvider (see layout.tsx), so
  // the sound toggle mutes this too.
  const playClick = useSound(click);
  const [visible, setVisible] = useState(false);
  const [activeId, setActiveId] = useState<ActiveId>(
    pathname === "/photography" ? "photography" : "home",
  );
  // Tooltip rendered outside the glass (see the comment above):
  // label plus the hovered icon's centre, in viewport coords.
  const [hoveredTooltip, setHoveredTooltip] = useState<{
    label: string;
    x: number;
    y: number;
  } | null>(null);

  const showTooltip = (
    event: ReactMouseEvent | React.FocusEvent,
    label: string,
  ) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setHoveredTooltip({
      label,
      x: rect.left + rect.width / 2,
      y: rect.top,
    });
  };
  // Section/top target waiting for a cross-page navigation to
  // finish rendering before the smooth scroll runs.
  const pendingRef = useRef<
    | { type: "section"; id: string }
    | { type: "top" }
    | null
  >(null);

  useEffect(() => {
    const onScroll = () => {
      // Never show during the loading intro, even if scrollY
      // somehow got past the threshold underneath the curtain
      // (that was the reported bug: a wheel scroll during the
      // intro slid the dock in while "Hallå" was still showing).
      // Lenis is stopped during the intro now, so this is a
      // second guard, not the primary fix.
      setVisible(
        window.scrollY > SCROLL_THRESHOLD && !isLenisScrollLocked(),
      );
      setActiveId(computeActiveId());
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [pathname]);

  useEffect(() => {
    if (!pendingRef.current) return;
    const pending = pendingRef.current;
    pendingRef.current = null;
    const timer = window.setTimeout(() => {
      if (pending.type === "top") smoothToTop();
      else smoothToElement(pending.id);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  const handleDockClick = (
    event: ReactMouseEvent,
    item: DockItem,
  ): void => {
    playClick();
    if (item.external || item.href === "/photography") return;
    if (item.href === "/") {
      event.preventDefault();
      setActiveId("home");
      if (pathname === "/") {
        smoothToTop();
        window.history.replaceState(null, "", "/");
      } else {
        pendingRef.current = { type: "top" };
        router.push("/", { scroll: false });
      }
      return;
    }
    if (item.href.startsWith("/#")) {
      const id = item.href.slice(2);
      event.preventDefault();
      setActiveId(id as ActiveId);
      if (pathname === "/") {
        smoothToElement(id);
        window.history.pushState(null, "", item.href);
      } else {
        pendingRef.current = { type: "section", id };
        router.push(item.href, { scroll: false });
      }
    }
  };

  return (
    <div
      className={`dock-shell pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 ${
        visible ? "translate-y-0 opacity-100" : "translate-y-24 opacity-0"
      }`}
    >
      <LiquidGlass
        filterId="dock-shuding-filter"
        radius={999}
        className="pointer-events-auto w-max p-2.5"
      >
          <nav aria-label="Site dock" className="flex items-center gap-1.5">
          {ITEMS.map((item) => {
            const isActive =
              (item.href === "/" && activeId === "home") ||
              (item.href === "/#about" && activeId === "about") ||
              (item.href === "/#tools" && activeId === "tools") ||
              (item.href === "/#projects" && activeId === "projects") ||
              (item.href === "/photography" &&
                activeId === "photography");
            const linkClass = `group relative flex h-12 w-12 items-center justify-center rounded-full transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/40 ${
              isActive
                ? "bg-foreground/15 text-foreground ring-1 ring-foreground/10"
                : "text-foreground/70 hover:bg-foreground/10 hover:text-foreground"
            }`;
            const iconClass =
              "transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-1 group-hover:scale-125";
            if (item.external) {
              return (
                <a
                  key={item.label}
                  href={item.href}
                  aria-label={item.label}
                  onClick={() => playClick()}
                  onMouseEnter={(event) => showTooltip(event, item.label)}
                  onMouseLeave={() => setHoveredTooltip(null)}
                  onFocus={(event) => showTooltip(event, item.label)}
                  onBlur={() => setHoveredTooltip(null)}
                  className={linkClass}
                >
                  <span className={iconClass}>{item.icon}</span>
                </a>
              );
            }
            return (
              <Link
                key={item.label}
                href={item.href}
                aria-label={item.label}
                onClick={(event) => handleDockClick(event, item)}
                onMouseEnter={(event) => showTooltip(event, item.label)}
                onMouseLeave={() => setHoveredTooltip(null)}
                onFocus={(event) => showTooltip(event, item.label)}
                onBlur={() => setHoveredTooltip(null)}
                className={linkClass}
              >
                <span className={iconClass}>{item.icon}</span>
              </Link>
            );
          })}
          </nav>
      </LiquidGlass>
      {hoveredTooltip && (
        <span
          aria-hidden="true"
          className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-full bg-foreground px-2.5 py-1 font-figtree text-xs whitespace-nowrap text-background"
          style={{
            left: hoveredTooltip.x,
            top: hoveredTooltip.y - 8,
          }}
        >
          {hoveredTooltip.label}
        </span>
      )}
    </div>
  );
}
