import { generateMap, modelInput } from "./model-client.js";

export async function estimateAlbedo(view, key) {
  const color = view?.color;
  if (!color?.file || !color.image?.naturalWidth || !color.image.naturalHeight) {
    throw Error("Load the view’s source photo before estimating albedo.");
  }
  const response = await fetch(color.file);
  if (!response.ok) throw Error("Could not read this view’s source photo.");
  const input = await modelInput(await response.blob(), color.image);
  const result = await generateMap("albedo", input, key);
  const file = URL.createObjectURL(result);
  try {
    const image = new Image();
    image.src = file;
    await image.decode();
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const aspect = color.image.naturalWidth / color.image.naturalHeight;
    if (!width || !height || Math.abs(width / height / aspect - 1) > 0.01) {
      throw Error("The albedo map has a different aspect ratio from the source photo.");
    }
    return {file, thumb: file, image, name: (view.name || color.name) + " · Albedo", owned: true, width, height};
  } catch (error) {
    URL.revokeObjectURL(file);
    throw error;
  }
}
