import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { readPref, useFetched, usePref, WEATHER_PLACE, writePref, type Place } from "../prefs";
import type { WidgetProps } from "../types";

/**
 * Weather now, from Open-Meteo (free, no account or key). Unlike the glass
 * widgets it sits on a solid sky of its own: blue by day, deep navy at
 * night, grey under cloud, slate in rain, ice in snow, violet in a storm.
 *
 * Where: the place set in Settings › Widgets, or until then the city of
 * Windows' time zone (only that city's name is looked up). Fahrenheit where
 * the region uses it. Refreshes every 15 minutes; click for the forecast.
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

/** The city in Windows' time zone ("Asia/Kolkata" → Kolkata), found once. */
const GUESS = "arcbar.weather.guess";
function useGuessedPlace(enabled: boolean): Place | null {
  const [place, setPlace] = useState<Place | null>(() => readPref<Place | null>(GUESS, null));
  useEffect(() => {
    if (!enabled || place) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
    const city = zone.split("/").pop()?.replace(/_/g, " ");
    if (!city || zone.startsWith("Etc")) return;
    fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`)
      .then((r) => r.json())
      .then((json: { results?: { name: string; latitude: number; longitude: number }[] }) => {
        const hit = json.results?.[0];
        if (!hit) return;
        const found = { name: hit.name, lat: hit.latitude, lon: hit.longitude };
        writePref(GUESS, found);
        setPlace(found);
      })
      .catch(() => {});
  }, [enabled, place]);
  return place;
}

const DEMO: Forecast = {
  current: { temperature_2m: 24, weather_code: 1, is_day: 1 },
  daily: { temperature_2m_max: [27], temperature_2m_min: [18] },
};

export function WeatherWidget({ demo }: WidgetProps) {
  const [chosen] = usePref<Place | null>(WEATHER_PLACE, null);
  const guessed = useGuessedPlace(!demo && !chosen);
  const place = chosen ?? guessed;
  const unit = fahrenheit() ? "fahrenheit" : "celsius";
  const url = place
    ? `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
      `&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min` +
      `&timezone=auto&forecast_days=1&temperature_unit=${unit}`
    : null;
  const { data: fetched } = useFetched<Forecast>(url, 15 * 60_000, "arcbar.weather.cache", !demo);
  const data = demo ? DEMO : fetched;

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
 *  parts drift gently (widgets.css). */
function WeatherIcon({ sky, day }: { sky: Sky; day: boolean }) {
  const orb = day ? (
    <g className="wx-sun">
      <circle cx="13" cy="13" r="5.2" fill="#ffd23f" />
      {Array.from({ length: 8 }, (_, i) => (
        <rect key={i} x="12.2" y="2.4" width="1.6" height="3.2" rx="0.8" fill="#ffd23f" transform={`rotate(${i * 45} 13 13)`} />
      ))}
    </g>
  ) : (
    <path className="wx-moon" d="M16.5 5.5a7 7 0 1 0 5 10.6A6 6 0 0 1 16.5 5.5z" fill="#f4f1de" />
  );
  const cloud = (dark = false) => (
    <path
      className="wx-cloud"
      d="M9 27h15.5a5 5 0 0 0 .6-10 7 7 0 0 0-13.4 2A4 4 0 0 0 9 27z"
      fill={dark ? "#9aa5b4" : "#f5f7fa"}
    />
  );
  return (
    <svg className={`wx wx-${sky}`} viewBox="0 0 32 32" width="34" height="34" aria-hidden>
      {(sky === "clear" || sky === "partly") && orb}
      {sky !== "clear" && cloud(sky === "rain" || sky === "storm" || sky === "drizzle")}
      {(sky === "rain" || sky === "drizzle") && (
        <g className="wx-drops" stroke="#7cc6ff" strokeWidth="1.6" strokeLinecap="round">
          <path d="M12 29.5v1.8M17 29.5v1.8M22 29.5v1.8" />
        </g>
      )}
      {sky === "snow" && (
        <g className="wx-drops" fill="#ffffff">
          <circle cx="12" cy="30" r="1.1" />
          <circle cx="17" cy="30.6" r="1.1" />
          <circle cx="22" cy="30" r="1.1" />
        </g>
      )}
      {sky === "storm" && <path className="wx-bolt" d="M17 24l-3.5 5h3l-1.5 3 5-5.5h-3l1.6-2.5z" fill="#ffd23f" />}
      {sky === "fog" && (
        <g stroke="#e6ebf1" strokeWidth="1.6" strokeLinecap="round">
          <path d="M8 29.5h16M10 31.5h12" />
        </g>
      )}
    </svg>
  );
}
