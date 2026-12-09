"""Generate one aligned PNG with Google's Interactions API."""
import base64
import binascii
import json
import urllib.error
import urllib.request

MODEL = "gemini-nano-banana-3"
URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
from pathlib import Path

PROMPTS = json.loads(Path(__file__).with_name("map-prompts.json").read_text())


class GenerationError(Exception):
    pass


def generate(kind, mime, image, key, original=None):
    instruction = PROMPTS[kind]
    image_format = {"type": "image", "mime_type": "image/png", "image_size": "2K"}
    image_part = {"type": "image", "mime_type": mime, "data": base64.b64encode(image).decode("ascii")}
    parts = [image_part]
    if kind == "view":
        if not original:
            raise GenerationError("Generating a new view requires the original photo.")
        original_mime, original_image = original
        parts = [
            {"type": "text", "text": "Image 1: warped render from the target camera."},
            image_part,
            {"type": "text", "text": "Image 2: original photo, appearance reference."},
            {"type": "image", "mime_type": original_mime, "data": base64.b64encode(original_image).decode("ascii")},
        ]
        image_format["background"] = "opaque"
    elif kind == "albedo":
        image_format["background"] = "opaque"
    else:
        instruction += " Return only one full-frame pixel-aligned PNG map. Keep the source aspect ratio, crop, viewpoint and object silhouettes. No text, labels, legends or side-by-side panels."
        if kind != "segment":
            instruction += " Retain the source's transparent areas."
    parts.append({"type": "text", "text": instruction})
    payload = {
        "model": MODEL,
        "input": parts,
        "response_format": image_format,
        "generation_config": {"thinking_level": "medium"},
        "store": False,
    }
    req = urllib.request.Request(URL, data=json.dumps(payload).encode(), headers={
        "x-goog-api-key": key, "Content-Type": "application/json", "Api-Revision": "2026-05-20",
    })
    try:
        with urllib.request.urlopen(req, timeout=300) as response:
            result = json.load(response)
    except urllib.error.HTTPError as exc:
        hints = {400:"Check the API key, model availability and image format.", 401:"Check the API key.", 403:"Check key permissions, project billing and regional availability.", 404:"Check that your project has access to Nano Banana 3.", 429:"Check your project quota or try again later."}
        raise GenerationError(f"Google API returned HTTP {exc.code}. "+hints.get(exc.code, "Try again later.")) from None
    except (OSError, ValueError) as exc:
        raise GenerationError("No valid response from Google. Check your network and proxy settings.") from exc
    for step in result.get("steps", []):
        if step.get("type") != "model_output":
            continue
        for part in step.get("content", []):
            if part.get("type") == "image" and part.get("data"):
                try:
                    output = base64.b64decode(part["data"], validate=True)
                except (ValueError, binascii.Error) as exc:
                    raise GenerationError("The image data returned by Google could not be decoded.") from exc
                if output.startswith(b"\x89PNG\r\n\x1a\n"):
                    return output
    raise GenerationError("The response did not include a PNG image.")
