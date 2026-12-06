import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { previewWidgetState } from "./catalog";
import type { WidgetPlace, WidgetState } from "./types";

export function useWidgetState() {
  const [state, setState] = useState<WidgetState | null>(() => isTauri() ? null : previewWidgetState);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let eventReceived = false;
    const subscription = listen<WidgetPlace[]>("widgets-changed", ({ payload }) => {
      eventReceived = true;
      if (active) setState({ layout: payload });
    }).catch(() => undefined);

    void subscription.then(async () => {
      if (!active) return;
      const current = await invoke<WidgetPlace[]>("get_widgets");
      if (active && !eventReceived) setState({ layout: current });
    }).catch(() => {
      if (active && !eventReceived) setState(previewWidgetState);
    });

    return () => {
      active = false;
      void subscription.then((unlisten) => unlisten?.());
    };
  }, []);

  return state;
}
