import type { ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { SETTINGS_GOTO, useFetched, usePref, WEATHER_PLACE, type Place } from "../prefs";
import type { WidgetProps } from "../types";

/**
 * Weather now, from Open-Meteo (free, no account or key). Unlike the glass
 * widgets it sits on a solid sky of its own: blue by day, deep navy at
 * night, grey under cloud, slate in rain, ice in snow, violet in a storm.
 *
 * Where: the city you set with the gear on its tile in Settings › Widgets.
 * Until then it says "Set city", and a click opens that popup (as the GitHub
 * widget's "Set username" does). Fahrenheit where the region uses it.
 * Refreshes every 15 minutes; click for the forecast.
 */

type Sky = "clear" | "partly" | "cloudy" | "fog" | "drizzle" | "rain" | "snow" | "storm";

/** WMO weather codes, as Open-Meteo gives them. */
function skyOf(code: number): Sky {
  if (code === 0) return "clear";
  if (code <= 2) return "partly";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if (code >= 51 && code <= 57) return "drizzle";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95) return "storm";
  return "cloudy";
}

const SKY_NAMES: Record<Sky, string> = {
  clear: "Clear",
  partly: "Partly cloudy",
  cloudy: "Cloudy",
  fog: "Fog",
  drizzle: "Drizzle",
  rain: "Rain",
  snow: "Snow",
  storm: "Thunderstorm",
};

type Forecast = {
  current: { temperature_2m: number; weather_code: number; is_day: number };
  daily: { temperature_2m_max: number[]; temperature_2m_min: number[] };
};

const fahrenheit = () => /-(US|LR|MM|BS|BZ|KY|PW)\b/.test(navigator.language);

const DEMO: Forecast = {
  current: { temperature_2m: 24, weather_code: 1, is_day: 1 },
  daily: { temperature_2m_max: [27], temperature_2m_min: [18] },
};

export function WeatherWidget({ demo }: WidgetProps) {
  const [place] = usePref<Place | null>(WEATHER_PLACE, null);
  const unit = fahrenheit() ? "fahrenheit" : "celsius";
  const url = place
    ? `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
      `&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min` +
      `&timezone=auto&forecast_days=1&temperature_unit=${unit}`
    : null;
  const { data: fetched } = useFetched<Forecast>(url, 15 * 60_000, "arcbar.weather.cache", !demo);
  const data = demo ? DEMO : fetched;

  if (!demo && !place) {
    return (
      <button
        className="cell weather-widget sky-partly is-day is-button is-empty"
        title="Show the weather: choose your city in Settings › Widgets"
        onClick={() => {
          // Open Settings with the weather's settings popup.
          void invoke("open_settings_window")
            .then(() => emitTo("settings", SETTINGS_GOTO, "weather"))
            .catch(() => {});
        }}
      >
        <WeatherIcon sky="partly" day />
        <span>Set city</span>
      </button>
    );
  }

  if (!data) {
    return (
      <button className="cell weather-widget sky-cloudy is-day is-loading" title="Weather: looking it up…" aria-label="Weather">
        <WeatherIcon sky="cloudy" day />
      </button>
    );
  }

  const sky = skyOf(data.current.weather_code);
  const day = data.current.is_day === 1;
  const temp = Math.round(data.current.temperature_2m);
  const hi = Math.round(data.daily.temperature_2m_max[0]);
  const lo = Math.round(data.daily.temperature_2m_min[0]);
  const name = demo ? "Your city" : place?.name ?? "";
  return (
    <button
      className={`cell weather-widget is-button sky-${sky} ${day ? "is-day" : "is-night"}`}
      title={`${name}: ${SKY_NAMES[sky]}, ${temp}°\nHigh ${hi}° · Low ${lo}°\nOpen the forecast`}
      onClick={() => !demo && void openUrl(`https://www.google.com/search?q=${encodeURIComponent(`weather ${name}`)}`).catch(() => {})}
    >
      <WeatherIcon sky={sky} day={day} />
      <span className="weather-text">
        <b className="weather-temp">{temp}°</b>
        <small className="weather-range">
          {hi}° / {lo}°
        </small>
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ icons */

/** The sky as a little picture: sun or moon, clouds, rain, snow, a bolt. Its
 *  parts drift gently (widgets.css).
 *
 *  Each part is its own layer: the same 32-unit drawing, stacked, in a plain
 *  element that carries the motion. Chromium only hands animations to the GPU
 *  on HTML elements; on parts inside one SVG they re-style and re-paint the
 *  icon on the main thread every frame, for as long as the widget is up. */
function WeatherIcon({ sky, day }: { sky: Sky; day: boolean }) {
  const layer = (motion: string | null, art: ReactNode, key: string) => (
    <span key={key} className={`wx-layer${motion ? ` ${motion}` : ""}`}>
      <svg viewBox="0 0 32 32" width="34" height="34">
        {art}
      </svg>
    </span>
  );
  const orb = day
    ? layer(
        "wx-sun",
        <>
          <circle cx="13" cy="13" r="5.2" fill="#ffd23f" />
          {Array.from({ length: 8 }, (_, i) => (
            <rect key={i} x="12.2" y="2.4" width="1.6" height="3.2" rx="0.8" fill="#ffd23f" transform={`rotate(${i * 45} 13 13)`} />
          ))}
        </>,
        "orb",
      )
    : layer("wx-moon", <path d="M16.5 5.5a7 7 0 1 0 5 10.6A6 6 0 0 1 16.5 5.5z" fill="#f4f1de" />, "orb");
  const cloud = (dark = false) =>
    layer(
      "wx-cloud",
      <path d="M9 27h15.5a5 5 0 0 0 .6-10 7 7 0 0 0-13.4 2A4 4 0 0 0 9 27z" fill={dark ? "#9aa5b4" : "#f5f7fa"} />,
      "cloud",
    );
  return (
    <span className={`wx wx-${sky}`} aria-hidden>
      {(sky === "clear" || sky === "partly") && orb}
      {sky !== "clear" && cloud(sky === "rain" || sky === "storm" || sky === "drizzle")}
      {(sky === "rain" || sky === "drizzle") &&
        layer(
          "wx-drops",
          <g stroke="#7cc6ff" strokeWidth="1.6" strokeLinecap="round">
            <path d="M12 29.5v1.8M17 29.5v1.8M22 29.5v1.8" />
          </g>,
          "drops",
        )}
      {sky === "snow" &&
        layer(
          "wx-drops",
          <g fill="#ffffff">
            <circle cx="12" cy="30" r="1.1" />
            <circle cx="17" cy="30.6" r="1.1" />
            <circle cx="22" cy="30" r="1.1" />
          </g>,
          "snow",
        )}
      {sky === "storm" && layer("wx-bolt", <path d="M17 24l-3.5 5h3l-1.5 3 5-5.5h-3l1.6-2.5z" fill="#ffd23f" />, "bolt")}
      {sky === "fog" &&
        layer(
          null,
          <g stroke="#e6ebf1" strokeWidth="1.6" strokeLinecap="round">
            <path d="M8 29.5h16M10 31.5h12" />
          </g>,
          "fog",
        )}
    </span>
  );
}
