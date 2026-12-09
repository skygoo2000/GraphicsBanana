# GraphicsBanana

An interactive WebGL 2 viewer for testing single-image depth, segmentation, normals, and gloss. Open the [live demo](https://skygoo2000.github.io/GraphicsBanana/) to choose the lantern mouse, the harbor, or your own photo. Both bundled cases include their saved material maps and load without an API key.

- Drag to orbit, Shift-drag to pan, and scroll to zoom. Front, Top and Side switch to orthographic views.
- Each view has its own expandable layer group. Select a view to recall its camera and source image. Toggle a group to compare clouds, or expand it to hide individual layers. Reset restores the selected layer’s initial geometry settings. Depth samples render as disconnected points.
- Choose **Synthesize view** to review two references. The target render defines the camera, silhouettes and lighting. The original scene photo provides texture and background detail. **Generate view** makes one photo and estimates its four maps. Each successful result adds a view to the same scene.
- **Estimate albedo** makes one optional request for the selected view. When lights are enabled, the viewer can shade this estimated base color using the view’s normals and gloss. Switch between photo colors and albedo to see how much original shading remains.
- In Composite, add a point light or spotlight. Drag its center, axes, or spotlight target to edit it.
- Import your own aligned maps, or choose a photo and select Estimate to request segmentation, depth, normals and gloss from Nano Banana 3. The browser splits the result into masked layers.
- On the public site, generation sends your image and your session key directly to Google's Gemini API. Generation uses your Google project quota. Local preview, light editing and example loading require no API requests to Google.

## Run locally

Run `python3 serve.py` in this directory, or double-click `启动.command` on macOS. The server prints its loopback URL. You can enter a Gemini key in the page, set `GEMINI_API_KEY` for the server, or use the included macOS Keychain helper. The page does not persist a key entered in the form.

## Implementation

The viewer uses native JavaScript and WebGL 2. The local server uses only the Python standard library. Model requests use 2K output with medium thinking. The generated maps estimate visible surfaces from one view, so moving the camera can reveal gaps. The original photo retains its original lighting.

The depth used for automatic estimation is relative inverse depth, encoded as white-near grayscale. When capturing a target camera, the viewer also records the visible scene depths. Matched pixels anchor the new cloud to the existing geometry; in holes it estimates scale from the overlap. Each sample is unprojected through the captured camera into shared world coordinates. A view with too little overlap remains available for 2D inspection. Coincident surfaces favor earlier views. New surfaces hidden from both input cameras, their colors and their depths are inferred.

The default camera is centered on the image. JPEGs with a 35 mm equivalent focal length use it to set the field of view. Perspective/orthographic projection, zoom and camera orientation are recorded per synthesized view. The separate metric RGB import mode uses the color encoding described in [Google’s visual perception guide](https://aistudio.google.com/learn/visual-perception-with-nano-banana-3) and [Gemini Cookbook notebook](https://github.com/google-gemini/cookbook/blob/main/quickstarts/Promptable_visual_perception.ipynb). The dual-reference request labels each image by role, following [Google’s multi-image generation guidance](https://ai.google.dev/gemini-api/docs/image-generation#use-14-images).

The metric depth color decoder is adapted from the [Google Gemini Cookbook](https://github.com/google-gemini/cookbook), under the included Apache 2.0 license.
