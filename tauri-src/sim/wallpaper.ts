let url = "";

/** One still desktop picture, shared by the stage and the glass. */
export function desktopWallpaper() {
  if (url) return url;
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 900;
  const g = canvas.getContext("2d");
  if (!g) return "";
  const sky = g.createLinearGradient(0, 0, 0, 900);
  sky.addColorStop(0, "#12182c");
  sky.addColorStop(0.42, "#3d5694");
  sky.addColorStop(0.68, "#e2a07a");
  sky.addColorStop(1, "#243044");
  g.fillStyle = sky;
  g.fillRect(0, 0, 1600, 900);

  g.fillStyle = "rgba(255, 236, 210, 0.95)";
  g.beginPath();
  g.arc(1080, 500, 64, 0, Math.PI * 2);
  g.fill();
  const glow = g.createRadialGradient(1080, 500, 40, 1080, 500, 220);
  glow.addColorStop(0, "rgba(255, 214, 170, 0.45)");
  glow.addColorStop(1, "rgba(255, 214, 170, 0)");
  g.fillStyle = glow;
  g.beginPath();
  g.arc(1080, 500, 220, 0, Math.PI * 2);
  g.fill();

  g.fillStyle = "#1a2233";
  g.beginPath();
  g.moveTo(0, 690);
  g.quadraticCurveTo(280, 560, 620, 670);
  g.quadraticCurveTo(980, 790, 1280, 620);
  g.quadraticCurveTo(1460, 540, 1600, 600);
  g.lineTo(1600, 900);
  g.lineTo(0, 900);
  g.fill();

  g.fillStyle = "#101722";
  g.beginPath();
  g.moveTo(0, 760);
  g.quadraticCurveTo(360, 680, 760, 790);
  g.quadraticCurveTo(1180, 900, 1600, 740);
  g.lineTo(1600, 900);
  g.lineTo(0, 900);
  g.fill();

  url = canvas.toDataURL("image/jpeg", 0.86);
  return url;
}
