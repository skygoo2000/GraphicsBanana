# GraphicsBanana

An interactive WebGL 2 viewer for testing single-image depth, segmentation, normals, and gloss. Open the [live demo](https://skygoo2000.github.io/GraphicsBanana/) to choose the lantern mouse, the harbor, or your own photo. Both bundled cases include their saved material maps and load without an API key.

- Drag to orbit, Shift-drag to pan, and scroll to zoom. Front, Top and Side switch to orthographic views.
- Select a layer to inspect its map stack. Depth samples render as disconnected points.
- In Composite, select **Synthesize view** to send the warped frame to Gemini. It generates a new photo and then estimates its four maps. The capture preserves the first photo’s aspect ratio and lens projection while using your current view and lighting. JPEG images with a 35 mm equivalent focal length use that metadata. Other images use the viewer’s default lens.
- In Composite, add a point light or spotlight. Drag its center, axes, or spotlight target to edit it.
- Import your own aligned maps, or choose a photo and select Estimate to request segmentation, depth, normals and gloss from Nano Banana 3. The browser splits the result into masked layers.
- On the public site, generation sends your image and your session key directly to Google's Gemini API. Generation uses your Google project quota. Local preview, light editing and example loading require no API requests to Google.

## Run locally

Run `python3 serve.py` in this directory, or double-click `启动.command` on macOS. The server prints its loopback URL. You can enter a Gemini key in the page, set `GEMINI_API_KEY` for the server, or use the included macOS Keychain helper. The page does not persist a key entered in the form.

## Implementation

The viewer uses native JavaScript and WebGL 2. The local server uses only the Python standard library. Model requests use 2K output with medium thinking. The generated maps estimate visible surfaces from one view, so moving the camera can reveal gaps. The original photo retains its original lighting.

The metric depth color decoder is adapted from the [Google Gemini Cookbook](https://github.com/google-gemini/cookbook), under the included Apache 2.0 license.
