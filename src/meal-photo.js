// The photo as it is sent: turned upright, small enough for a model to judge a
// plate of food, and re-encoded, which drops the location and other camera data.
const LONG_EDGE = 1536;

export async function preparePhoto(file) {
  let picture;
  try {
    picture = await createImageBitmap(file);
  } catch {
    throw Error("这张照片打不开，请换一张 JPG 或 PNG");
  }
  const scale = Math.min(1, LONG_EDGE / Math.max(picture.width, picture.height)),
    canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const context = canvas.getContext("2d");
  // JPEG has no transparency; without this a cut-out picture turns black.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}
