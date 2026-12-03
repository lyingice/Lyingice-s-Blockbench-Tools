(() => {
    'use strict';
    const PLUGIN_ID = 'color_replacer';
    const VERSION = '2.0.0';
    const SETTINGS_KEY = 'color_replacer_settings_v2';
    const DEFAULT_SETTINGS = {
        tolerance: 8,
        matchMode: 'lab',
        alphaThreshold: 1,
        selectionOnly: false,
        colorLimit: 64,
        sortMode: 'hue',
        clusterCount: 8,
        hueShift: 0,
        saturation: 1,
        lightness: 1,
    };

    // ==================== 颜色工具 ====================
    const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

    function normalizeHex(value) {
        if (typeof value !== 'string') return null;
        const match = value.trim().match(/^#?([0-9a-fA-F]{6})$/);
        return match ? '#' + match[1].toLowerCase() : null;
    }

    function hexToRgb(hex) {
        const normalized = normalizeHex(hex);
        if (!normalized) return null;
        const value = parseInt(normalized.slice(1), 16);
        return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
    }

    function rgbToHex(r, g, b) {
        return '#' + [r, g, b].map(channel => {
            const hex = clamp(Math.round(channel), 0, 255).toString(16);
            return hex.length === 1 ? '0' + hex : hex;
        }).join('');
    }

    function rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const l = (max + min) / 2;
        if (max === min) return { h: 0, s: 0, l };
        const d = max - min;
        const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        let h;
        if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        return { h: h / 6, s, l };
    }

    function hueToRgb(p, q, t) {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    }

    function hslToRgb(h, s, l) {
        h = ((h % 1) + 1) % 1;
        s = clamp(s, 0, 1);
        l = clamp(l, 0, 1);
        if (s === 0) {
            const value = Math.round(l * 255);
            return { r: value, g: value, b: value };
        }
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        return {
            r: Math.round(hueToRgb(p, q, h + 1 / 3) * 255),
            g: Math.round(hueToRgb(p, q, h) * 255),
            b: Math.round(hueToRgb(p, q, h - 1 / 3) * 255),
        };
    }

    function shiftHex(hex, hueShift, saturation, lightness) {
        const rgb = hexToRgb(hex);
        if (!rgb) return hex;
        const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
        const shifted = hslToRgb(
            hsl.h + (Number(hueShift) || 0) / 360,
            hsl.s * (Number(saturation) || 1),
            hsl.l * (Number(lightness) || 1)
        );
        return rgbToHex(shifted.r, shifted.g, shifted.b);
    }

    function rgbToLab(r, g, b) {
        const linear = value => {
            value /= 255;
            return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
        };
        const rl = linear(r), gl = linear(g), bl = linear(b);
        let x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
        let y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.0721750);
        let z = (rl * 0.0193339 + gl * 0.1191920 + bl * 0.9503041) / 1.08883;
        const f = value => value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116;
        x = f(x); y = f(y); z = f(z);
        return { l: 116 * y - 16, a: 500 * (x - y), b: 200 * (y - z) };
    }

    function deltaE76(a, b) {
        const dl = a.l - b.l, da = a.a - b.a, db = a.b - b.b;
        return Math.sqrt(dl * dl + da * da + db * db);
    }

    function rgbDistance(a, b) {
        const dr = a.r - b.r, dg = a.g - b.g, db = a.b - b.b;
        return Math.sqrt(dr * dr + dg * dg + db * db);
    }

    function luminance(r, g, b) {
        return 0.299 * r + 0.587 * g + 0.114 * b;
    }

    function escapeHTML(value) {
        return String(value ?? '').replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        })[character]);
    }

    function hashString(value) {
        let hash = 2166136261;
        for (let i = 0; i < value.length; i++) {
            hash ^= value.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
        return hash >>> 0;
    }

    function mulberry32(seed) {
        let value = seed >>> 0;
        return function () {
            value = (value + 0x6D2B79F5) >>> 0;
            let t = value;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    // ==================== 纹理工具 ====================
    function allTextures() {
        if (typeof Texture !== 'undefined' && Array.isArray(Texture.all)) return Texture.all.slice();
        if (Project && Array.isArray(Project.textures)) return Project.textures.slice();
        return [];
    }

    function preferredTexture() {
        if (typeof Texture !== 'undefined' && Texture.selected) return Texture.selected;
        try {
            if (typeof UVEditor !== 'undefined' && UVEditor.texture) return UVEditor.texture;
        } catch (error) { /* ignore */ }
        return allTextures()[0] || null;
    }

    function textureLabel(texture) {
        return `${texture.name || texture.uuid || 'texture'} (${texture.width || '?'}×${texture.height || '?'})`;
    }

    function textureKey(texture) {
        return texture?.uuid || texture?.name || '';
    }

    function getEditCanvas(texture) {
        try {
            const active = texture.getActiveCanvas?.();
            if (active?.canvas?.width > 0) return active.canvas;
        } catch (error) { /* ignore */ }
        if (texture?.canvas?.width > 0) return texture.canvas;
        return null;
    }

    function readCanvasImageData(texture) {
        const canvas = getEditCanvas(texture);
        if (!canvas) return null;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return null;
        return { canvas, ctx, imageData: ctx.getImageData(0, 0, canvas.width, canvas.height) };
    }

    function texturePixelRatios(texture) {
        const canvas = getEditCanvas(texture);
        const width = canvas?.width || texture.width || 0;
        const height = canvas?.height || texture.height || 0;
        const uvWidth = Math.max(1e-6, Number(texture.getUVWidth?.() ?? Project?.texture_width ?? 16));
        const uvHeight = Math.max(1e-6, Number(texture.getUVHeight?.() ?? Project?.texture_height ?? 16));
        return {
            width, height,
            ratioX: width > 0 ? width / uvWidth : 1,
            ratioY: height > 0 ? height / uvHeight : 1,
        };
    }

    function getPaletteColors() {
        try {
            if (typeof ColorPanel !== 'undefined' && Array.isArray(ColorPanel.palette)) {
                return ColorPanel.palette.map(normalizeHex).filter(Boolean);
            }
        } catch (error) { /* ignore */ }
        return [];
    }

    // ==================== 颜色提取 ====================
    function colorGroup(hex) {
        const rgb = hexToRgb(hex);
        if (!rgb) return 'gray';
        const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
        if (hsl.s < 0.12 || hsl.l < 0.06 || hsl.l > 0.95) return 'gray';
        const hue = hsl.h * 360;
        if (hue < 20 || hue >= 340) return 'red';
        if (hue < 45) return 'orange';
        if (hue < 70) return 'yellow';
        if (hue < 165) return 'green';
        if (hue < 200) return 'cyan';
        if (hue < 260) return 'blue';
        if (hue < 300) return 'purple';
        return 'magenta';
    }

    function sortEntries(entries, sortMode) {
        const list = entries.slice();
        const luminanceOf = hex => {
            const rgb = hexToRgb(hex);
            return rgb ? luminance(rgb.r, rgb.g, rgb.b) : 0;
        };
        if (sortMode === 'count') {
            list.sort((a, b) => b.count - a.count || luminanceOf(a.hex) - luminanceOf(b.hex));
            return list;
        }
        if (sortMode === 'lightness') {
            list.sort((a, b) => luminanceOf(a.hex) - luminanceOf(b.hex));
            return list;
        }
        const order = ['gray', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'magenta'];
        const groups = new Map(order.map(key => [key, []]));
        for (const entry of list) groups.get(colorGroup(entry.hex)).push(entry);
        const result = [];
        for (const key of order) {
            const group = groups.get(key);
            group.sort((a, b) => luminanceOf(a.hex) - luminanceOf(b.hex));
            result.push(...group);
        }
        return result;
    }

    function extractColors(texture, options = {}) {
        const data = readCanvasImageData(texture);
        if (!data) return [];
        const alphaThreshold = clamp(Number(options.alphaThreshold ?? 1), 0, 255);
        const maxColors = clamp(Math.round(Number(options.maxColors ?? 64)), 1, 4096);
        const counts = new Map();
        const pixels = data.imageData.data;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i + 3] < alphaThreshold) continue;
            const key = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
            counts.set(key, (counts.get(key) || 0) + 1);
        }
        let entries = [];
        for (const [key, count] of counts) {
            entries.push({
                hex: rgbToHex((key >> 16) & 255, (key >> 8) & 255, key & 255),
                count,
            });
        }
        entries.sort((a, b) => b.count - a.count);
        const truncated = entries.length > maxColors;
        if (truncated) entries = entries.slice(0, maxColors);
        return { colors: sortEntries(entries, options.sortMode || 'hue'), totalUnique: counts.size, truncated };
    }

    // ==================== 聚类 ====================
    function samplePixels(texture, alphaThreshold) {
        const data = readCanvasImageData(texture);
        if (!data) return [];
        const { canvas, imageData } = data;
        const total = canvas.width * canvas.height;
        const step = Math.max(1, Math.round(Math.sqrt(total / 25000)));
        const pixels = [];
        const source = imageData.data;
        for (let y = 0; y < canvas.height; y += step) {
            for (let x = 0; x < canvas.width; x += step) {
                const index = (y * canvas.width + x) * 4;
                if (source[index + 3] < alphaThreshold) continue;
                pixels.push([source[index], source[index + 1], source[index + 2]]);
            }
        }
        return pixels;
    }

    function kMeansPlusPlus(pixels, k, random) {
        if (!pixels.length) return [];
        k = Math.min(k, pixels.length);
        const centers = [];
        centers.push(pixels[Math.floor(random() * pixels.length)].slice());
        const distances = new Array(pixels.length).fill(Infinity);
        while (centers.length < k) {
            let total = 0;
            for (let i = 0; i < pixels.length; i++) {
                const center = centers[centers.length - 1];
                const dx = pixels[i][0] - center[0];
                const dy = pixels[i][1] - center[1];
                const dz = pixels[i][2] - center[2];
                const distance = dx * dx + dy * dy + dz * dz;
                if (distance < distances[i]) distances[i] = distance;
                total += distances[i];
            }
            if (total <= 1e-9) {
                while (centers.length < k) centers.push(pixels[Math.floor(random() * pixels.length)].slice());
                break;
            }
            let target = random() * total;
            let selected = pixels.length - 1;
            for (let i = 0; i < pixels.length; i++) {
                target -= distances[i];
                if (target <= 0) { selected = i; break; }
            }
            centers.push(pixels[selected].slice());
        }
        return { centers, distances };
    }

    function extractClusters(texture, options = {}) {
        const alphaThreshold = clamp(Number(options.alphaThreshold ?? 1), 0, 255);
        const count = clamp(Math.round(Number(options.clusterCount ?? 8)), 2, 32);
        const pixels = samplePixels(texture, alphaThreshold);
        if (!pixels.length) return { colors: [], truncated: false, totalUnique: 0 };
        const random = mulberry32(hashString(`${texture.name || ''}:${texture.width}x${texture.height}:${count}`));
        const initial = kMeansPlusPlus(pixels, count, random);
        let centers = initial.centers;
        let assignments = new Array(pixels.length).fill(0);

        for (let iteration = 0; iteration < 24; iteration++) {
            let changed = false;
            for (let i = 0; i < pixels.length; i++) {
                let best = 0;
                let bestDistance = Infinity;
                for (let j = 0; j < centers.length; j++) {
                    const dx = pixels[i][0] - centers[j][0];
                    const dy = pixels[i][1] - centers[j][1];
                    const dz = pixels[i][2] - centers[j][2];
                    const distance = dx * dx + dy * dy + dz * dz;
                    if (distance < bestDistance) {
                        bestDistance = distance;
                        best = j;
                    }
                }
                if (assignments[i] !== best) {
                    assignments[i] = best;
                    changed = true;
                }
            }
            const sums = Array.from({ length: centers.length }, () => [0, 0, 0, 0]);
            for (let i = 0; i < pixels.length; i++) {
                const cluster = assignments[i];
                sums[cluster][0] += pixels[i][0];
                sums[cluster][1] += pixels[i][1];
                sums[cluster][2] += pixels[i][2];
                sums[cluster][3]++;
            }
            for (let j = 0; j < centers.length; j++) {
                if (sums[j][3] > 0) {
                    centers[j] = [
                        sums[j][0] / sums[j][3],
                        sums[j][1] / sums[j][3],
                        sums[j][2] / sums[j][3],
                    ];
                }
            }
            if (!changed) break;
        }

        const counts = new Array(centers.length).fill(0);
        for (const assignment of assignments) counts[assignment] = (counts[assignment] || 0) + 1;
        const entries = centers.map((center, index) => ({
            hex: rgbToHex(center[0], center[1], center[2]),
            count: counts[index] || 0,
        })).filter(entry => entry.count > 0);
        return {
            colors: sortEntries(entries, 'hue'),
            totalUnique: entries.length,
            truncated: false,
        };
    }

    // ==================== 匹配与替换 ====================
    function createMatcher(mappings, options = {}) {
        const metric = options.matchMode === 'rgb' ? 'rgb' : 'lab';
        const tolerance = clamp(Number(options.tolerance ?? 8), 0, 200);
        const entries = mappings
            .filter(mapping => normalizeHex(mapping.source))
            .map(mapping => {
                const sourceRgb = hexToRgb(mapping.source);
                const targetRgb = normalizeHex(mapping.target);
                return {
                    source: normalizeHex(mapping.source),
                    sourceRgb,
                    sourceLab: rgbToLab(sourceRgb.r, sourceRgb.g, sourceRgb.b),
                    targetRgb: targetRgb ? hexToRgb(targetRgb) : null,
                };
            });
        const cache = new Map();
        return function (r, g, b) {
            const key = (r << 16) | (g << 8) | b;
            if (cache.has(key)) return cache.get(key);
            const lab = metric === 'lab' ? rgbToLab(r, g, b) : null;
            let best = null;
            let bestDistance = Infinity;
            for (const entry of entries) {
                const distance = metric === 'lab'
                    ? deltaE76(lab, entry.sourceLab)
                    : rgbDistance({ r, g, b }, entry.sourceRgb);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = entry;
                }
            }
            let result = null;
            if (best && bestDistance <= tolerance && best.targetRgb) {
                const sameRgb = best.targetRgb.r === best.sourceRgb.r
                    && best.targetRgb.g === best.sourceRgb.g
                    && best.targetRgb.b === best.sourceRgb.b;
                if (!sameRgb) result = best.targetRgb;
            }
            cache.set(key, result);
            return result;
        };
    }

    function replaceImageData(imageData, matcher, mask, alphaThreshold) {
        const data = imageData.data;
        let replaced = 0;
        for (let i = 0, pixel = 0; i < data.length; i += 4, pixel++) {
            if (data[i + 3] < alphaThreshold) continue;
            if (mask && !mask[pixel]) continue;
            const target = matcher(data[i], data[i + 1], data[i + 2]);
            if (!target) continue;
            data[i] = target.r;
            data[i + 1] = target.g;
            data[i + 2] = target.b;
            replaced++;
        }
        return replaced;
    }

    // ==================== 选中区域遮罩 ====================
    function collectSelectedNodes() {
        const nodes = [];
        const seen = new Set();
        const push = node => {
            if (!node || seen.has(node.uuid)) return;
            seen.add(node.uuid);
            nodes.push(node);
        };
        if (typeof Group !== 'undefined') {
            for (const group of Group.selected || []) push(group);
            for (const group of Group.multi_selected || []) push(group);
        }
        for (const element of Outliner.selected || []) push(element);
        return nodes;
    }

    function collectSelectedCubes(nodes) {
        const cubes = new Map();
        const meshes = [];
        const visit = node => {
            if (typeof Cube !== 'undefined' && node instanceof Cube) {
                cubes.set(node.uuid, node);
            } else if (typeof Group !== 'undefined' && node instanceof Group) {
                node.forEachChild(child => visit(child));
            } else if (typeof Mesh !== 'undefined' && node instanceof Mesh) {
                meshes.push(node);
            }
        };
        for (const node of nodes) visit(node);
        return { cubes: [...cubes.values()], meshes };
    }

    function selectedFacesFor(cube) {
        try {
            const faces = typeof UVEditor !== 'undefined' && typeof UVEditor.getSelectedFaces === 'function'
                ? UVEditor.getSelectedFaces(cube)
                : null;
            return Array.isArray(faces) ? new Set(faces) : new Set();
        } catch (error) {
            return new Set();
        }
    }

    function markRect(mask, width, height, minU, minV, maxU, maxV, ratioX, ratioY) {
        const x0 = Math.max(0, Math.floor(minU * ratioX));
        const x1 = Math.min(width, Math.ceil(maxU * ratioX));
        const y0 = Math.max(0, Math.floor(minV * ratioY));
        const y1 = Math.min(height, Math.ceil(maxV * ratioY));
        let count = 0;
        for (let y = y0; y < y1; y++) {
            const v = (y + 0.5) / ratioY;
            if (v < minV - 1e-6 || v > maxV + 1e-6) continue;
            for (let x = x0; x < x1; x++) {
                const u = (x + 0.5) / ratioX;
                if (u < minU - 1e-6 || u > maxU + 1e-6) continue;
                const index = y * width + x;
                if (!mask[index]) {
                    mask[index] = 1;
                    count++;
                }
            }
        }
        return count;
    }

    function buildSelectionMask(texture) {
        const canvas = getEditCanvas(texture);
        if (!canvas) return { mask: null, count: 0 };
        const { width, height, ratioX, ratioY } = texturePixelRatios(texture);
        const mask = new Uint8Array(width * height);
        const nodes = collectSelectedNodes();
        if (!nodes.length) return { mask, count: 0 };
        const { cubes, meshes } = collectSelectedCubes(nodes);
        let count = 0;

        for (const cube of cubes) {
            if (cube.box_uv) cube.preview_controller?.updateUV?.(cube);
            const selected = selectedFacesFor(cube);
            for (const faceKey of ['north', 'south', 'east', 'west', 'up', 'down']) {
                if (selected.size && !selected.has(faceKey)) continue;
                const face = cube.faces?.[faceKey];
                if (!face || face.enabled === false) continue;
                if (face.getTexture?.() !== texture) continue;
                const uv = face.uv;
                if (!Array.isArray(uv) || uv.length !== 4) continue;
                count += markRect(mask, width, height,
                    Math.min(uv[0], uv[2]), Math.min(uv[1], uv[3]),
                    Math.max(uv[0], uv[2]), Math.max(uv[1], uv[3]),
                    ratioX, ratioY);
            }
        }

        for (const mesh of meshes) {
            for (const faceKey in mesh.faces) {
                const face = mesh.faces[faceKey];
                if (face.getTexture?.() !== texture) continue;
                let rect = null;
                try { rect = face.getBoundingRect?.() || null; } catch (error) { rect = null; }
                if (!rect) continue;
                count += markRect(mask, width, height, rect.ax, rect.ay, rect.bx, rect.by, ratioX, ratioY);
            }
        }

        return { mask, count };
    }

    // ==================== 应用 ====================
    function applyMappingsToTexture(texture, mappings, options = {}) {
        if (!texture) return { ok: false, error: '未找到贴图。' };
        const normalizedMappings = (mappings || [])
            .map(mapping => ({
                source: normalizeHex(mapping.source),
                target: normalizeHex(mapping.target),
            }))
            .filter(mapping => mapping.source);
        if (!normalizedMappings.length) return { ok: false, error: '没有可用的颜色映射。' };

        const matcher = createMatcher(normalizedMappings, options);
        const alphaThreshold = clamp(Number(options.alphaThreshold ?? 1), 0, 255);
        let mask = null;
        if (options.selectionOnly) {
            const built = buildSelectionMask(texture);
            if (!built.count) return { ok: false, error: '“仅选中区域”已开启，但没有找到使用该贴图的选中方块或面。' };
            mask = built.mask;
        }

        let replaced = 0;
        Undo.initEdit({ textures: [texture], bitmap: true });
        try {
            if (typeof texture.edit === 'function') {
                texture.edit(canvas => {
                    const ctx = canvas.getContext('2d', { willReadFrequently: true });
                    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                    replaced = replaceImageData(imageData, matcher, mask, alphaThreshold);
                    if (replaced > 0) ctx.putImageData(imageData, 0, 0);
                }, { no_undo: true });
            } else {
                const canvas = getEditCanvas(texture);
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                replaced = replaceImageData(imageData, matcher, mask, alphaThreshold);
                if (replaced > 0) ctx.putImageData(imageData, 0, 0);
            }

            if (replaced === 0) {
                Undo.cancelEdit(true);
                return { ok: false, error: '没有匹配到可替换的像素。请检查源色、容差或选中区域。' };
            }
            Undo.finishEdit('一键换色', { textures: [texture], bitmap: true });
        } catch (error) {
            Undo.cancelEdit(true);
            return { ok: false, error: error?.message || String(error) };
        }

        Canvas.updateAllUVs?.();
        Canvas.updatePixelGrid?.();
        Canvas.updateAll?.();
        texture.updateMaterial?.();
        return { ok: true, replaced, colors: normalizedMappings.length, texture };
    }

    // ==================== 状态与设置 ====================
    let state = null;
    let dialog = null;
    let actions = [];
    let mcpQueueEntry = null;
    const mcpDisposers = [];

    function loadSettings() {
        try {
            const raw = localStorage.getItem(SETTINGS_KEY);
            if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
        } catch (error) { /* ignore */ }
        return { ...DEFAULT_SETTINGS };
    }

    function saveSettings() {
        if (!state) return;
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify({
                tolerance: state.tolerance,
                matchMode: state.matchMode,
                alphaThreshold: state.alphaThreshold,
                selectionOnly: state.selectionOnly,
                colorLimit: state.colorLimit,
                sortMode: state.sortMode,
                clusterCount: state.clusterCount,
                hueShift: state.hsl.hueShift,
                saturation: state.hsl.saturation,
                lightness: state.hsl.lightness,
            }));
        } catch (error) { /* ignore */ }
    }

    function reloadColors({ preserveTargets = false } = {}) {
        if (!state?.texture) return;
        const oldMappings = state.mappings || [];
        const result = state.mode === 'cluster'
            ? extractClusters(state.texture, {
                alphaThreshold: state.alphaThreshold,
                clusterCount: state.clusterCount,
            })
            : extractColors(state.texture, {
                alphaThreshold: state.alphaThreshold,
                maxColors: state.colorLimit,
                sortMode: state.sortMode,
            });
        const colors = result.colors || [];
        const mappings = colors.map(color => ({
            source: color.hex,
            target: state.partial ? color.hex : null,
            paletteIndex: null,
            count: color.count,
        }));

        if (preserveTargets && oldMappings.length) {
            const oldEntries = oldMappings.map(mapping => {
                const rgb = hexToRgb(mapping.source);
                return {
                    source: mapping.source,
                    target: mapping.target,
                    paletteIndex: mapping.paletteIndex,
                    lab: rgb ? rgbToLab(rgb.r, rgb.g, rgb.b) : null,
                };
            });
            for (const mapping of mappings) {
                const rgb = hexToRgb(mapping.source);
                if (!rgb) continue;
                const lab = rgbToLab(rgb.r, rgb.g, rgb.b);
                let best = null;
                let bestDistance = Infinity;
                for (const entry of oldEntries) {
                    if (!entry.lab) continue;
                    const distance = deltaE76(lab, entry.lab);
                    if (distance < bestDistance) {
                        bestDistance = distance;
                        best = entry;
                    }
                }
                if (best) {
                    mapping.target = best.target;
                    mapping.paletteIndex = best.paletteIndex;
                }
            }
        }

        state.colors = colors;
        state.mappings = mappings;
        state.truncated = Boolean(result.truncated);
        state.totalUnique = result.totalUnique || colors.length;
        state.selectedIndex = -1;
        state.maskInfo = state.selectionOnly ? buildSelectionMask(state.texture) : null;
        renderRows();
        schedulePreview();
    }

    function mappedCount() {
        return state?.mappings.filter(mapping => normalizeHex(mapping.target)).length || 0;
    }

    // ==================== 预览 ====================
    function schedulePreview() {
        if (!state) return;
        if (state.previewTimer) clearTimeout(state.previewTimer);
        state.previewTimer = setTimeout(() => {
            state.previewTimer = null;
            updatePreview();
        }, 120);
    }

    function scheduleReload(preserveTargets = true) {
        if (!state) return;
        if (state.reloadTimer) clearTimeout(state.reloadTimer);
        state.reloadTimer = setTimeout(() => {
            state.reloadTimer = null;
            reloadColors({ preserveTargets });
            updateStatusOnly();
        }, 180);
    }

    function updatePreview() {
        if (!state?.texture) return;
        const data = readCanvasImageData(state.texture);
        if (!data) return;
        const { canvas, imageData } = data;
        const originalCanvas = document.getElementById('cr_original');
        const previewCanvas = document.getElementById('cr_preview');
        if (!originalCanvas || !previewCanvas) return;

        originalCanvas.width = canvas.width;
        originalCanvas.height = canvas.height;
        originalCanvas.getContext('2d').drawImage(canvas, 0, 0);

        const copy = new ImageData(new Uint8ClampedArray(imageData.data), imageData.width, imageData.height);
        const matcher = createMatcher(state.mappings, {
            matchMode: state.matchMode,
            tolerance: state.tolerance,
        });
        if (state.selectionOnly) {
            state.maskInfo = buildSelectionMask(state.texture);
        }
        const mask = state.selectionOnly ? (state.maskInfo?.mask || null) : null;
        const count = replaceImageData(copy, matcher, mask, state.alphaThreshold);

        previewCanvas.width = canvas.width;
        previewCanvas.height = canvas.height;
        previewCanvas.getContext('2d').putImageData(copy, 0, 0);

        const status = document.getElementById('cr_status');
        if (status) {
            const mapped = mappedCount();
            const maskText = state.selectionOnly
                ? ` · 仅选中区域${state.maskInfo?.count ? '' : '（无匹配选中面）'}`
                : '';
            const truncateText = state.truncated ? ` · 仅显示最常见 ${state.colors.length} 色` : '';
            status.textContent = `${state.colors.length} 种源色 · ${mapped} 种已映射 · 预览替换 ${count.toLocaleString()} 像素${maskText}${truncateText}`;
        }
    }

    // ==================== 渲染 ====================
    function paletteHTML() {
        const palette = getPaletteColors();
        if (!palette.length) {
            return '<span class="cr-hint">调色板为空。可以在 Blockbench 调色板中添加颜色，或直接使用每行的取色器。</span>';
        }
        return palette.map((color, index) => {
            const rgb = hexToRgb(color) || { r: 0, g: 0, b: 0 };
            const brightness = luminance(rgb.r, rgb.g, rgb.b);
            const textColor = brightness < 128 ? '#ffffff' : '#333333';
            return `<button type="button" class="cr-palette-swatch" data-action="pick-palette" data-index="${index}" title="调色板 #${index + 1} ${color}" style="background:${color};color:${textColor}">${index + 1}</button>`;
        }).join('');
    }

    function rowsHTML() {
        if (!state?.mappings.length) {
            return '<div class="cr-empty">该贴图没有提取到颜色。</div>';
        }
        return state.mappings.map((mapping, index) => {
            const target = normalizeHex(mapping.target);
            const selected = index === state.selectedIndex ? ' selected' : '';
            return `<div class="cr-row${selected}" data-action="select-row" data-index="${index}">
                <span class="cr-index">${index + 1}</span>
                <span class="cr-swatch" style="background:${mapping.source}"></span>
                <span class="cr-hex">${mapping.source}</span>
                <span class="cr-count">${(mapping.count || 0).toLocaleString()}</span>
                <span class="cr-arrow">→</span>
                <input type="color" class="cr-color-input" data-color-index="${index}" value="${target || mapping.source}" title="选择目标颜色">
                <span class="cr-hex" data-target-hex="${index}">${target || '跳过'}</span>
                ${mapping.paletteIndex ? `<span class="cr-badge">#${mapping.paletteIndex}</span>` : '<span></span>'}
                <button type="button" class="cr-mini" data-action="source-row" data-index="${index}" title="设为源色">=</button>
                <button type="button" class="cr-mini" data-action="clear-row" data-index="${index}" title="跳过此颜色">×</button>
            </div>`;
        }).join('');
    }

    function renderRows() {
        const container = document.getElementById('cr_rows');
        if (container) container.innerHTML = rowsHTML();
    }

    function renderPalette() {
        const container = document.getElementById('cr_palette');
        if (container) container.innerHTML = paletteHTML();
    }

    function renderHeaderInfo() {
        const info = document.getElementById('cr_texture_info');
        if (!info || !state?.texture) return;
        info.textContent = textureLabel(state.texture) + (state.texture.layers_enabled ? ' · 编辑当前图层' : '');
    }

    function updateStatusOnly() {
        const status = document.getElementById('cr_status');
        if (!status) return;
        const mapped = mappedCount();
        const maskText = state.selectionOnly
            ? ` · 仅选中区域${state.maskInfo?.count ? '' : '（无匹配选中面）'}`
            : '';
        const truncateText = state.truncated ? ` · 仅显示最常见 ${state.colors.length} 色` : '';
        status.textContent = `${state.colors.length} 种源色 · ${mapped} 种已映射${maskText}${truncateText}`;
    }

    // ==================== 对话框 ====================
    function dialogHTML() {
        const settings = state;
        const textureOptions = state.textures.length > 1
            ? `<select id="cr_texture" class="cr-select">${state.textures.map(texture =>
                `<option value="${escapeHTML(textureKey(texture))}" ${texture === state.texture ? 'selected' : ''}>${escapeHTML(textureLabel(texture))}</option>`
            ).join('')}</select>`
            : `<span id="cr_texture_info" class="cr-info-text">${escapeHTML(textureLabel(state.texture))}${state.texture.layers_enabled ? ' · 编辑当前图层' : ''}</span>`;

        const clusterControl = state.mode === 'cluster' ? `
            <div class="cr-control-group">
                <label>聚类数量</label>
                <input type="range" id="cr_cluster_count" min="2" max="32" step="1" value="${settings.clusterCount}">
                <output id="cr_cluster_count_value">${settings.clusterCount}</output>
                <span class="cr-hint">修改后自动重新聚类</span>
            </div>` : '';

        return `
        <style>
            .cr-root { color: var(--color-text, #ddd); font-size: 12px; max-height: 68vh; overflow-y: auto; padding-right: 4px; }
            .cr-root * { box-sizing: border-box; }
            .cr-top { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px; }
            .cr-panel { background: var(--color-button, #333); border: 1px solid var(--color-border, #555); border-radius: 6px; padding: 8px 10px; }
            .cr-panel h4 { margin: 0 0 6px; font-size: 12px; font-weight: 600; opacity: .85; }
            .cr-control-group { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 4px 0; }
            .cr-control-group label { min-width: 76px; opacity: .85; }
            .cr-control-group output { min-width: 30px; font-family: monospace; text-align: right; }
            .cr-select, .cr-number { background: var(--color-background, #222); color: var(--color-text, #ddd); border: 1px solid var(--color-border, #555); border-radius: 4px; padding: 3px 5px; }
            .cr-info-text { font-family: monospace; opacity: .9; }
            .cr-preview { display: flex; gap: 10px; align-items: flex-start; }
            .cr-preview-box { flex: 1; min-width: 0; text-align: center; }
            .cr-preview-box canvas { width: 100%; max-height: 160px; object-fit: contain; image-rendering: pixelated; background: repeating-conic-gradient(#444 0 25%, #555 0 50%) 50% / 12px 12px; border: 1px solid var(--color-border, #555); border-radius: 4px; }
            .cr-preview-label { font-size: 11px; opacity: .7; margin-bottom: 3px; }
            .cr-status { margin-top: 5px; font-size: 11px; opacity: .85; }
            .cr-rows { max-height: 230px; overflow: auto; border: 1px solid var(--color-border, #555); border-radius: 5px; padding: 3px; background: var(--color-background, #222); }
            .cr-row { display: grid; grid-template-columns: 24px 22px 64px 46px 16px 26px 64px 34px 24px 24px; gap: 5px; align-items: center; padding: 3px 5px; border-radius: 4px; cursor: pointer; }
            .cr-row:hover { background: color-mix(in srgb, var(--color-button, #444) 70%, transparent); }
            .cr-row.selected { outline: 2px solid var(--color-accent, #2196f3); outline-offset: -2px; }
            .cr-index { font-weight: 700; opacity: .6; text-align: right; }
            .cr-swatch { width: 20px; height: 20px; border-radius: 4px; border: 1px solid #0004; }
            .cr-hex { font-family: monospace; font-size: 11px; opacity: .9; overflow: hidden; text-overflow: ellipsis; }
            .cr-count { font-size: 10px; opacity: .6; text-align: right; }
            .cr-arrow { opacity: .5; text-align: center; }
            .cr-color-input { width: 26px; height: 22px; padding: 0; border: 1px solid var(--color-border, #555); border-radius: 3px; background: transparent; cursor: pointer; }
            .cr-badge { font-size: 10px; opacity: .65; text-align: center; }
            .cr-mini { width: 22px; height: 20px; padding: 0; font-size: 11px; line-height: 1; border: 1px solid var(--color-border, #555); border-radius: 3px; background: var(--color-button, #444); color: var(--color-text, #ddd); cursor: pointer; }
            .cr-palette-row { display: flex; flex-wrap: wrap; gap: 3px; margin: 4px 0; max-height: 90px; overflow: auto; }
            .cr-palette-swatch { width: 28px; height: 28px; border-radius: 4px; border: 1px solid #0005; cursor: pointer; font-size: 10px; font-weight: 700; text-shadow: 0 0 2px #0006; display: flex; align-items: flex-end; justify-content: flex-end; padding: 1px 3px; }
            .cr-hint { opacity: .6; font-size: 11px; }
            .cr-empty { padding: 12px; text-align: center; opacity: .6; }
            .cr-buttons { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 5px; }
            .cr-buttons .btn { font-size: 11px; padding: 3px 9px; }
            .cr-section { margin-top: 8px; }
            .cr-hsl { display: grid; grid-template-columns: auto 1fr auto; gap: 6px 8px; align-items: center; }
            .cr-hsl input { width: 100%; }
            .cr-hsl output { font-family: monospace; min-width: 36px; text-align: right; }
        </style>
        <div class="cr-root" id="cr_root">
            <div class="cr-panel">
                <div class="cr-control-group">
                    <label>贴图</label>
                    ${textureOptions}
                    <button type="button" class="btn btn-default" data-action="refresh-colors" title="重新读取当前贴图的颜色">刷新颜色</button>
                </div>
                <div class="cr-control-group">
                    <label>匹配方式</label>
                    <select id="cr_match_mode" class="cr-select">
                        <option value="lab" ${settings.matchMode === 'lab' ? 'selected' : ''}>感知 (Lab)</option>
                        <option value="rgb" ${settings.matchMode === 'rgb' ? 'selected' : ''}>RGB</option>
                    </select>
                    <label>容差</label>
                    <input type="range" id="cr_tolerance" min="0" max="100" step="1" value="${settings.tolerance}" style="width:120px">
                    <output id="cr_tolerance_value">${settings.tolerance}</output>
                </div>
                <div class="cr-control-group">
                    <label>最小 Alpha</label>
                    <input type="range" id="cr_alpha" min="0" max="255" step="1" value="${settings.alphaThreshold}" style="width:100px">
                    <output id="cr_alpha_value">${settings.alphaThreshold}</output>
                    <label style="min-width:auto"><input type="checkbox" id="cr_selection_only" ${settings.selectionOnly ? 'checked' : ''}> 仅选中方块/面区域</label>
                </div>
                <div class="cr-control-group">
                    <label>颜色上限</label>
                    <select id="cr_color_limit" class="cr-select">
                        ${[16, 32, 48, 64, 96, 128, 256].map(value => `<option value="${value}" ${settings.colorLimit === value ? 'selected' : ''}>${value}</option>`).join('')}
                    </select>
                    <label>排序</label>
                    <select id="cr_sort" class="cr-select">
                        <option value="hue" ${settings.sortMode === 'hue' ? 'selected' : ''}>色相分组</option>
                        <option value="count" ${settings.sortMode === 'count' ? 'selected' : ''}>出现次数</option>
                        <option value="lightness" ${settings.sortMode === 'lightness' ? 'selected' : ''}>明度</option>
                    </select>
                    ${clusterControl}
                </div>
            </div>

            <div class="cr-panel cr-section">
                <h4>预览</h4>
                <div class="cr-preview">
                    <div class="cr-preview-box">
                        <div class="cr-preview-label">原图</div>
                        <canvas id="cr_original"></canvas>
                    </div>
                    <div class="cr-preview-box">
                        <div class="cr-preview-label">替换后</div>
                        <canvas id="cr_preview"></canvas>
                    </div>
                </div>
                <div id="cr_status" class="cr-status"></div>
            </div>

            <div class="cr-panel cr-section">
                <h4>快速 HSL 调色（生成所有目标色）</h4>
                <div class="cr-hsl">
                    <label>色相偏移</label>
                    <input type="range" id="cr_hue" min="-180" max="180" step="1" value="${settings.hsl.hueShift}">
                    <output id="cr_hue_value">${settings.hsl.hueShift}°</output>
                    <label>饱和度</label>
                    <input type="range" id="cr_sat" min="0" max="200" step="1" value="${Math.round(settings.hsl.saturation * 100)}">
                    <output id="cr_sat_value">${Math.round(settings.hsl.saturation * 100)}%</output>
                    <label>亮度</label>
                    <input type="range" id="cr_light" min="0" max="200" step="1" value="${Math.round(settings.hsl.lightness * 100)}">
                    <output id="cr_light_value">${Math.round(settings.hsl.lightness * 100)}%</output>
                </div>
                <div class="cr-buttons">
                    <button type="button" class="btn btn-primary" data-action="hsl-generate">按 HSL 生成目标色</button>
                    <button type="button" class="btn btn-default" data-action="reset-source">重置为源色</button>
                </div>
            </div>

            <div class="cr-panel cr-section">
                <h4>颜色映射 <span class="cr-hint">点击行选中，然后点调色板；也可以直接点每行的取色器</span></h4>
                <div id="cr_rows" class="cr-rows"></div>
                <div class="cr-buttons">
                    <button type="button" class="btn btn-default" data-action="fill-order">按调色板顺序填满</button>
                    <button type="button" class="btn btn-default" data-action="fill-nearest">按最近颜色填满</button>
                    <button type="button" class="btn btn-default" data-action="fill-current">用当前颜色填选中行</button>
                    <button type="button" class="btn btn-default" data-action="clear-all">全部跳过</button>
                </div>
            </div>

            <div class="cr-panel cr-section">
                <h4>调色板 <span class="cr-hint">点击颜色填入选中的行；未选行时填入第一个空行</span></h4>
                <div id="cr_palette" class="cr-palette-row"></div>
                <div class="cr-buttons">
                    <button type="button" class="btn btn-default" data-action="refresh-palette">刷新调色板</button>
                    <button type="button" class="btn btn-default" data-action="copy-palette">复制调色板十六进制</button>
                </div>
            </div>
        </div>`;
    }

    function syncControlsFromState() {
        const setValue = (id, value) => {
            const element = document.getElementById(id);
            if (element) element.value = String(value);
        };
        const setText = (id, value) => {
            const element = document.getElementById(id);
            if (element) element.textContent = String(value);
        };
        setValue('cr_tolerance', state.tolerance);
        setText('cr_tolerance_value', state.tolerance);
        setValue('cr_alpha', state.alphaThreshold);
        setText('cr_alpha_value', state.alphaThreshold);
        setValue('cr_cluster_count', state.clusterCount);
        setText('cr_cluster_count_value', state.clusterCount);
        const selection = document.getElementById('cr_selection_only');
        if (selection) selection.checked = state.selectionOnly;
        const matchMode = document.getElementById('cr_match_mode');
        if (matchMode) matchMode.value = state.matchMode;
        const limit = document.getElementById('cr_color_limit');
        if (limit) limit.value = String(state.colorLimit);
        const sort = document.getElementById('cr_sort');
        if (sort) sort.value = state.sortMode;
    }

    // ==================== 交互 ====================
    function pickPaletteColor(index) {
        if (!state) return;
        const palette = getPaletteColors();
        const color = palette[index];
        if (!color) return;
        let row = state.selectedIndex;
        if (row < 0 || row >= state.mappings.length) {
            row = state.mappings.findIndex(mapping => !normalizeHex(mapping.target));
        }
        if (row < 0) {
            Blockbench.showQuickMessage('所有颜色都已映射。先点一行再选调色板颜色。', 2200);
            return;
        }
        state.mappings[row].target = color;
        state.mappings[row].paletteIndex = index + 1;
        state.selectedIndex = row;
        renderRows();
        schedulePreview();
    }

    function fillFromPaletteOrder() {
        const palette = getPaletteColors();
        if (!palette.length) {
            Blockbench.showQuickMessage('调色板为空。请先在 Blockbench 调色板中添加颜色。', 2600);
            return;
        }
        state.mappings.forEach((mapping, index) => {
            mapping.target = palette[index % palette.length];
            mapping.paletteIndex = (index % palette.length) + 1;
        });
        renderRows();
        schedulePreview();
    }

    function fillFromPaletteNearest() {
        const palette = getPaletteColors();
        if (!palette.length) {
            Blockbench.showQuickMessage('调色板为空。', 2400);
            return;
        }
        const paletteLabs = palette.map(hex => {
            const rgb = hexToRgb(hex);
            return { hex, lab: rgb ? rgbToLab(rgb.r, rgb.g, rgb.b) : null };
        }).filter(entry => entry.lab);
        if (!paletteLabs.length) return;
        state.mappings.forEach((mapping, index) => {
            const rgb = hexToRgb(mapping.source);
            if (!rgb) return;
            const lab = rgbToLab(rgb.r, rgb.g, rgb.b);
            let best = paletteLabs[0];
            let bestDistance = Infinity;
            for (const entry of paletteLabs) {
                const distance = deltaE76(lab, entry.lab);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = entry;
                }
            }
            mapping.target = best.hex;
            mapping.paletteIndex = palette.indexOf(best.hex) + 1;
        });
        renderRows();
        schedulePreview();
    }

    function fillFromCurrentColor() {
        if (!state) return;
        let color = null;
        try {
            color = normalizeHex(typeof ColorPanel !== 'undefined' ? ColorPanel.get?.() : null);
        } catch (error) { color = null; }
        if (!color) {
            Blockbench.showQuickMessage('无法读取 Blockbench 当前颜色。', 2200);
            return;
        }
        const row = state.selectedIndex;
        if (row < 0) {
            Blockbench.showQuickMessage('请先点击一行目标色。', 2200);
            return;
        }
        state.mappings[row].target = color;
        state.mappings[row].paletteIndex = null;
        renderRows();
        schedulePreview();
    }

    function clearAllTargets() {
        if (!state) return;
        state.mappings.forEach(mapping => {
            mapping.target = null;
            mapping.paletteIndex = null;
        });
        state.selectedIndex = -1;
        renderRows();
        schedulePreview();
    }

    function resetToSource() {
        if (!state) return;
        state.mappings.forEach(mapping => {
            mapping.target = mapping.source;
            mapping.paletteIndex = null;
        });
        state.selectedIndex = -1;
        renderRows();
        schedulePreview();
    }

    function generateFromHsl() {
        if (!state) return;
        const hue = Number(document.getElementById('cr_hue')?.value || 0);
        const saturation = Number(document.getElementById('cr_sat')?.value || 100) / 100;
        const lightness = Number(document.getElementById('cr_light')?.value || 100) / 100;
        state.hsl = { hueShift: hue, saturation, lightness };
        state.mappings.forEach(mapping => {
            mapping.target = shiftHex(mapping.source, hue, saturation, lightness);
            mapping.paletteIndex = null;
        });
        renderRows();
        schedulePreview();
        saveSettings();
    }

    function refreshColors(preserveTargets = true) {
        reloadColors({ preserveTargets });
        renderHeaderInfo();
        updateStatusOnly();
    }

    function scheduleClusterRecompute() {
        if (!state || state.mode !== 'cluster') return;
        if (state.clusterTimer) clearTimeout(state.clusterTimer);
        const status = document.getElementById('cr_status');
        if (status) status.textContent = '重新聚类中…';
        state.clusterTimer = setTimeout(() => {
            state.clusterTimer = null;
            reloadColors({ preserveTargets: true });
            updateStatusOnly();
        }, 280);
    }

    function handleClick(event) {
        if (!state) return;
        const actionElement = event.target.closest('[data-action]');
        if (!actionElement) return;
        const action = actionElement.dataset.action;
        const index = Number(actionElement.dataset.index);
        if (action === 'select-row') {
            if (event.target.closest('input,button')) return;
            state.selectedIndex = index;
            renderRows();
            return;
        }
        if (action === 'pick-palette') {
            pickPaletteColor(index);
            return;
        }
        switch (action) {
            case 'clear-row':
                state.mappings[index].target = null;
                state.mappings[index].paletteIndex = null;
                renderRows();
                schedulePreview();
                break;
            case 'source-row':
                state.mappings[index].target = state.mappings[index].source;
                state.mappings[index].paletteIndex = null;
                renderRows();
                schedulePreview();
                break;
            case 'fill-order': fillFromPaletteOrder(); break;
            case 'fill-nearest': fillFromPaletteNearest(); break;
            case 'fill-current': fillFromCurrentColor(); break;
            case 'clear-all': clearAllTargets(); break;
            case 'reset-source': resetToSource(); break;
            case 'hsl-generate': generateFromHsl(); break;
            case 'refresh-colors': refreshColors(true); break;
            case 'refresh-palette': renderPalette(); break;
            case 'copy-palette': {
                const text = getPaletteColors().join('\n');
                if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(text).then(
                        () => Blockbench.showQuickMessage('调色板已复制。', 1800),
                        () => Blockbench.showQuickMessage('复制失败。', 2000)
                    );
                } else {
                    const textarea = document.createElement('textarea');
                    textarea.value = text;
                    document.body.append(textarea);
                    textarea.select();
                    try { document.execCommand('copy'); } catch (error) { /* ignore */ }
                    textarea.remove();
                    Blockbench.showQuickMessage('调色板已复制。', 1800);
                }
                break;
            }
        }
    }

    function handleInput(event) {
        if (!state) return;
        const target = event.target;
        if (target.matches('input.cr-color-input[data-color-index]')) {
            const index = Number(target.dataset.colorIndex);
            state.mappings[index].target = normalizeHex(target.value);
            state.mappings[index].paletteIndex = null;
            const label = document.querySelector(`[data-target-hex="${index}"]`);
            if (label) label.textContent = normalizeHex(target.value) || '跳过';
            schedulePreview();
            return;
        }
        if (target.id === 'cr_tolerance') {
            state.tolerance = Number(target.value);
            const output = document.getElementById('cr_tolerance_value');
            if (output) output.textContent = target.value;
            schedulePreview();
            return;
        }
        if (target.id === 'cr_alpha') {
            state.alphaThreshold = Number(target.value);
            const output = document.getElementById('cr_alpha_value');
            if (output) output.textContent = target.value;
            scheduleReload(true);
            return;
        }
        if (target.id === 'cr_cluster_count') {
            state.clusterCount = Number(target.value);
            const output = document.getElementById('cr_cluster_count_value');
            if (output) output.textContent = target.value;
            scheduleClusterRecompute();
            return;
        }
        if (target.id === 'cr_hue' || target.id === 'cr_sat' || target.id === 'cr_light') {
            if (target.id === 'cr_hue') state.hsl.hueShift = Number(target.value);
            if (target.id === 'cr_sat') state.hsl.saturation = Number(target.value) / 100;
            if (target.id === 'cr_light') state.hsl.lightness = Number(target.value) / 100;
            const output = document.getElementById(target.id + '_value');
            if (output) {
                output.textContent = target.id === 'cr_hue'
                    ? `${target.value}°`
                    : `${target.value}%`;
            }
        }
    }

    function handleChange(event) {
        if (!state) return;
        const target = event.target;
        if (target.id === 'cr_match_mode') {
            state.matchMode = target.value === 'rgb' ? 'rgb' : 'lab';
            schedulePreview();
            return;
        }
        if (target.id === 'cr_selection_only') {
            state.selectionOnly = target.checked;
            state.maskInfo = state.selectionOnly ? buildSelectionMask(state.texture) : null;
            schedulePreview();
            saveSettings();
            return;
        }
        if (target.id === 'cr_color_limit') {
            state.colorLimit = Number(target.value);
            scheduleReload(true);
            saveSettings();
            return;
        }
        if (target.id === 'cr_sort') {
            state.sortMode = target.value;
            scheduleReload(true);
            saveSettings();
            return;
        }
        if (target.id === 'cr_texture') {
            const texture = state.textures.find(item => textureKey(item) === target.value) || state.textures[0];
            if (!texture) return;
            state.texture = texture;
            state.maskInfo = null;
            reloadColors({ preserveTargets: false });
            renderHeaderInfo();
            updateStatusOnly();
            schedulePreview();
        }
    }

    function cleanupDialog() {
        if (!state) return;
        if (state.previewTimer) clearTimeout(state.previewTimer);
        if (state.clusterTimer) clearTimeout(state.clusterTimer);
        if (state.reloadTimer) clearTimeout(state.reloadTimer);
        state.previewTimer = null;
        state.clusterTimer = null;
        state.reloadTimer = null;
        state.cleanup?.();
        state.cleanup = null;
    }

    function openDialog(mode = 'exact', partial = false) {
        if (dialog) {
            try { dialog.close(); } catch (error) { /* ignore */ }
            dialog = null;
            state = null;
        }
        if (!Project || Project.type === 'start') {
            Blockbench.showQuickMessage('请先新建或打开一个项目。', 2600);
            return;
        }
        const textures = allTextures();
        if (!textures.length) {
            Blockbench.showQuickMessage('当前工程没有贴图。请先创建或导入一张贴图。', 3000);
            return;
        }
        const texture = preferredTexture() || textures[0];
        if (!texture) return;
        if (!getEditCanvas(texture)) {
            Blockbench.showQuickMessage('贴图尚未加载完成，无法读取像素。', 2600);
            return;
        }

        const settings = loadSettings();
        state = {
            mode,
            partial,
            texture,
            textures,
            colors: [],
            mappings: [],
            selectedIndex: -1,
            tolerance: clamp(Number(settings.tolerance), 0, 100),
            matchMode: settings.matchMode === 'rgb' ? 'rgb' : 'lab',
            alphaThreshold: clamp(Number(settings.alphaThreshold), 0, 255),
            selectionOnly: settings.selectionOnly === true,
            colorLimit: clamp(Number(settings.colorLimit), 1, 4096),
            sortMode: ['hue', 'count', 'lightness'].includes(settings.sortMode) ? settings.sortMode : 'hue',
            clusterCount: clamp(Math.round(Number(settings.clusterCount) || 8), 2, 32),
            hsl: {
                hueShift: Number(settings.hueShift) || 0,
                saturation: clamp(Number(settings.saturation) || 1, 0, 2),
                lightness: clamp(Number(settings.lightness) || 1, 0, 2),
            },
            maskInfo: null,
            previewTimer: null,
            clusterTimer: null,
            reloadTimer: null,
            truncated: false,
            totalUnique: 0,
            cleanup: null,
        };

        reloadColors({ preserveTargets: false });
        if (state.selectionOnly) state.maskInfo = buildSelectionMask(state.texture);

        dialog = new Dialog({
            id: 'color_replacer_dialog_v2',
            title: mode === 'cluster' ? '聚类换色' : (partial ? '不完全换色' : '一键换色'),
            width: 860,
            height: 720,
            lines: [dialogHTML()],
            buttons: ['应用替换', '取消'],
            onOpen() {
                setTimeout(() => {
                    if (!state || !dialog) return;
                    renderRows();
                    renderPalette();
                    syncControlsFromState();
                    const root = document.getElementById('cr_root');
                    if (root && state) {
                        const clickHandler = event => handleClick(event);
                        const inputHandler = event => handleInput(event);
                        const changeHandler = event => handleChange(event);
                        root.addEventListener('click', clickHandler);
                        root.addEventListener('input', inputHandler);
                        root.addEventListener('change', changeHandler);
                        state.cleanup = () => {
                            root.removeEventListener('click', clickHandler);
                            root.removeEventListener('input', inputHandler);
                            root.removeEventListener('change', changeHandler);
                        };
                    }
                    updatePreview();
                }, 30);
            },
            onConfirm() {
                if (!state) return true;
                const result = applyMappingsToTexture(state.texture, state.mappings, {
                    tolerance: state.tolerance,
                    matchMode: state.matchMode,
                    alphaThreshold: state.alphaThreshold,
                    selectionOnly: state.selectionOnly,
                });
                if (!result.ok) {
                    Blockbench.showQuickMessage(result.error, 3200);
                    return false;
                }
                saveSettings();
                Blockbench.showQuickMessage(
                    `换色完成：替换 ${result.replaced.toLocaleString()} 个像素 · ${mappedCount()} 种颜色映射`,
                    3000
                );
                return true;
            },
            onCancel() {
                saveSettings();
                cleanupDialog();
                return true;
            },
            onClose() {
                saveSettings();
                cleanupDialog();
                state = null;
                dialog = null;
            },
        });
        dialog.show();
    }

    // ==================== MCP ====================
    function findTexture(name) {
        const textures = allTextures();
        if (!name) return preferredTexture() || textures[0] || null;
        return textures.find(texture => texture.uuid === name || texture.name === name) || null;
    }

    function installMcpBridge() {
        if (typeof globalThis === 'undefined') return;
        if (globalThis.MCP_QUEUE == null) globalThis.MCP_QUEUE = [];
        if (!Array.isArray(globalThis.MCP_QUEUE)) return;
        const entry = {
            plugin: PLUGIN_ID,
            setup(mcp) {
                if (!mcp?.z?.object || typeof mcp.registerTool !== 'function') return;
                const json = data => typeof mcp.createJsonResult === 'function'
                    ? mcp.createJsonResult(data)
                    : { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
                const register = options => {
                    try {
                        const dispose = mcp.registerTool(options);
                        if (typeof dispose === 'function') mcpDisposers.push(dispose);
                    } catch (error) {
                        console.warn('[color_replacer] MCP 工具注册失败', error);
                    }
                };
                register({
                    name: 'color_replacer_list_colors',
                    description: '列出指定贴图（默认当前贴图）中的主要颜色及其像素数量，用于规划换色映射。',
                    parameters: mcp.z.object({
                        texture: mcp.z.string().optional().describe('贴图名称或 UUID，默认当前选中贴图'),
                        maxColors: mcp.z.number().int().min(1).max(256).default(64).describe('最多返回多少种颜色'),
                        alphaThreshold: mcp.z.number().int().min(0).max(255).default(1).describe('最小 alpha，低于该值的像素忽略'),
                        sortMode: mcp.z.enum(['hue', 'count', 'lightness']).default('hue').describe('颜色排序方式'),
                    }),
                    annotations: { title: '列出贴图颜色', readOnlyHint: true },
                    execute(args) {
                        const texture = findTexture(args.texture);
                        if (!texture) return json({ ok: false, error: '找不到贴图。' });
                        const result = extractColors(texture, {
                            maxColors: args.maxColors,
                            alphaThreshold: args.alphaThreshold,
                            sortMode: args.sortMode,
                        });
                        return json({
                            ok: true,
                            texture: texture.name,
                            colors: result.colors,
                            totalUnique: result.totalUnique,
                            truncated: result.truncated,
                        });
                    },
                });
                register({
                    name: 'color_replacer_apply',
                    description: '对贴图执行颜色替换。可以传入 from→to 映射；也可以只给 hueShift/saturation/lightness，让插件自动提取颜色并生成目标色。',
                    parameters: mcp.z.object({
                        texture: mcp.z.string().optional().describe('贴图名称或 UUID，默认当前选中贴图'),
                        mappings: mcp.z.array(mcp.z.object({
                            from: mcp.z.string().regex(/^#[0-9a-fA-F]{6}$/),
                            to: mcp.z.string().regex(/^#[0-9a-fA-F]{6}$/),
                        })).optional().describe('源色到目标色的映射'),
                        hueShift: mcp.z.number().min(-180).max(180).default(0).describe('没有 mappings 时，对所有颜色做色相偏移'),
                        saturation: mcp.z.number().min(0).max(2).default(1).describe('饱和度倍率'),
                        lightness: mcp.z.number().min(0).max(2).default(1).describe('亮度倍率'),
                        tolerance: mcp.z.number().min(0).max(100).default(8),
                        matchMode: mcp.z.enum(['lab', 'rgb']).default('lab'),
                        alphaThreshold: mcp.z.number().int().min(0).max(255).default(1),
                        selectionOnly: mcp.z.boolean().default(false).describe('只替换选中方块/面覆盖的 UV 像素'),
                        colorLimit: mcp.z.number().int().min(1).max(256).default(64),
                    }),
                    annotations: { title: '执行一键换色' },
                    execute(args) {
                        const texture = findTexture(args.texture);
                        if (!texture) return json({ ok: false, error: '找不到贴图。' });
                        let mappings = Array.isArray(args.mappings) ? args.mappings : [];
                        if (mappings.length) {
                            mappings = mappings.map(mapping => ({
                                source: mapping.from,
                                target: mapping.to,
                            }));
                        }
                        if (!mappings.length) {
                            const extracted = extractColors(texture, {
                                maxColors: args.colorLimit,
                                alphaThreshold: args.alphaThreshold,
                                sortMode: 'hue',
                            });
                            mappings = extracted.colors.map(color => ({
                                source: color.hex,
                                target: shiftHex(color.hex, args.hueShift, args.saturation, args.lightness),
                            }));
                        }
                        const result = applyMappingsToTexture(texture, mappings, {
                            tolerance: args.tolerance,
                            matchMode: args.matchMode,
                            alphaThreshold: args.alphaThreshold,
                            selectionOnly: args.selectionOnly,
                        });
                        return json({
                            ...result,
                            texture: texture.name,
                            mappings: mappings.length,
                        });
                    },
                });
                for (const [actionId, name] of [
                    ['color_replacer', 'color_replacer_open'],
                    ['color_replacer_partial', 'color_replacer_open_partial'],
                    ['color_replacer_cluster', 'color_replacer_open_cluster'],
                ]) {
                    try {
                        const dispose = mcp.exposeAction(actionId, {
                            name,
                            annotations: { title: '一键换色' },
                        });
                        if (typeof dispose === 'function') mcpDisposers.push(dispose);
                    } catch (error) {
                        console.warn('[color_replacer] MCP 动作暴露失败', error);
                    }
                }
            },
        };
        globalThis.MCP_QUEUE.push(entry);
        mcpQueueEntry = entry;
    }

    function removeMcpBridge() {
        if (mcpQueueEntry && Array.isArray(globalThis.MCP_QUEUE)) {
            const index = globalThis.MCP_QUEUE.indexOf(mcpQueueEntry);
            if (index >= 0) globalThis.MCP_QUEUE.splice(index, 1);
        }
        mcpQueueEntry = null;
        for (const dispose of mcpDisposers.splice(0)) {
            try { dispose(); } catch (error) { console.warn('[color_replacer] MCP 工具注销失败', error); }
        }
    }

    // ==================== 注册 ====================
    if (typeof BBPlugin === 'undefined' && typeof Plugin === 'undefined') {
        if (typeof module !== 'undefined') {
            module.exports = {
                hexToRgb, rgbToHex, rgbToHsl, hslToRgb, shiftHex, rgbToLab, deltaE76,
                extractColors, extractClusters, createMatcher, replaceImageData,
                buildSelectionMask, applyMappingsToTexture, DEFAULT_SETTINGS,
            };
        }
        return;
    }

    const host = typeof BBPlugin !== 'undefined' ? BBPlugin : Plugin;
    host.register(PLUGIN_ID, {
        title: '一键换色',
        icon: 'palette',
        author: 'Lying_ice',
        description: '换色工具 v2：支持精确/不完全/聚类换色、自定义目标色、HSL 一键调色、最近色匹配、选中区域遮罩、实时预览与正确撤销。',
        version: VERSION,
        min_version: '5.2.0',
        variant: 'both',
        onload() {
            const createAction = (id, name, mode, partial) => {
                const action = new Action(id, {
                    name,
                    icon: 'palette',
                    condition: () => Boolean(Project) && Boolean(Modes.edit || Modes.paint),
                    click() { openDialog(mode, partial); },
                });
                actions.push(action);
                MenuBar.addAction(action, 'tools');
                return action;
            };
            const exact = createAction('color_replacer', '一键换色', 'exact', false);
            createAction('color_replacer_partial', '不完全换色', 'exact', true);
            createAction('color_replacer_cluster', '聚类换色', 'cluster', false);
            try {
                if (typeof Toolbars !== 'undefined' && Toolbars.palette) Toolbars.palette.add(exact);
            } catch (error) {
                console.warn('[color_replacer] 无法添加到调色板工具栏', error);
            }
            installMcpBridge();
            if (typeof window !== 'undefined') {
                window.ColorReplacer = {
                    open: openDialog,
                    apply: applyMappingsToTexture,
                    listColors: (texture, options) => extractColors(texture || preferredTexture(), options),
                };
            }
        },
        onunload() {
            removeMcpBridge();
            cleanupDialog();
            if (dialog) {
                try { dialog.close(); } catch (error) { /* ignore */ }
                dialog = null;
            }
            state = null;
            while (actions.length) actions.pop().delete();
            if (typeof window !== 'undefined' && window.ColorReplacer) delete window.ColorReplacer;
        },
    });
})();
