(() => {
    'use strict';
    const FACE_KEYS = ['north', 'south', 'east', 'west', 'up', 'down'];
    // Blockbench/Minecraft axes: north = -Z, south = +Z, east = +X, west = -X.
    const FACE_NORMALS = {
        north: [0, 0, -1],
        south: [0, 0, 1],
        east: [1, 0, 0],
        west: [-1, 0, 0],
        up: [0, 1, 0],
        down: [0, -1, 0],
    };
    const DEFAULT_SETTINGS = {
        scope: 'selection',
        samples: 128,
        sampleMethod: 'uniform',
        shadowSize: 16,
        highlightSize: 8,
        shadowColor: '#240b37',
        shadowAlpha: .45,
        shadowGamma: 1,
        highlightColor: '#e7e6b8',
        highlightAlpha: .25,
        highlightGamma: .5,
        groundPlane: true,
        retainTransparency: true,
        sampleTransparency: false,
        skipShared: false,
        offset: .05,
    };
    const SETTINGS_KEY = 'cube_baked_ao_settings';

    const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

    function hexToRgb(hex) {
        const match = String(hex || '').trim().match(/^#?([0-9a-fA-F]{6})$/);
        if (!match) return { r: 255, g: 255, b: 255 };
        const value = parseInt(match[1], 16);
        return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
    }

    function colorToHex(value) {
        if (typeof value === 'string') {
            const match = value.trim().match(/^#?([0-9a-fA-F]{6})$/);
            return match ? '#' + match[1] : '#ffffff';
        }
        if (value && typeof value.toHex === 'function') {
            const hex = String(value.toHex());
            return hex.startsWith('#') ? hex : '#' + hex;
        }
        if (value && typeof value.toString === 'function') {
            const match = value.toString().trim().match(/^#?([0-9a-fA-F]{6})$/);
            if (match) return '#' + match[1];
        }
        return '#ffffff';
    }

    function normalizeSettings(input = {}) {
        const merged = { ...DEFAULT_SETTINGS, ...(input || {}) };
        const settings = {
            scope: merged.scope === 'all' ? 'all' : 'selection',
            samples: clamp(Math.round(Number(merged.samples) || DEFAULT_SETTINGS.samples), 1, 4096),
            sampleMethod: merged.sampleMethod === 'random' ? 'random' : 'uniform',
            shadowSize: clamp(Number(merged.shadowSize) || DEFAULT_SETTINGS.shadowSize, .01, 256),
            highlightSize: clamp(Number(merged.highlightSize) || DEFAULT_SETTINGS.highlightSize, .01, 256),
            shadowColor: colorToHex(merged.shadowColor),
            shadowAlpha: clamp(Number(merged.shadowAlpha), 0, 1),
            shadowGamma: clamp(Number(merged.shadowGamma) || DEFAULT_SETTINGS.shadowGamma, .1, 4),
            highlightColor: colorToHex(merged.highlightColor),
            highlightAlpha: clamp(Number(merged.highlightAlpha), 0, 1),
            highlightGamma: clamp(Number(merged.highlightGamma) || DEFAULT_SETTINGS.highlightGamma, .1, 4),
            groundPlane: merged.groundPlane !== false,
            retainTransparency: merged.retainTransparency !== false,
            sampleTransparency: merged.sampleTransparency === true,
            skipShared: merged.skipShared === true,
            offset: clamp(Number(merged.offset) || DEFAULT_SETTINGS.offset, .001, 2),
        };
        if (!Number.isFinite(settings.shadowAlpha)) settings.shadowAlpha = DEFAULT_SETTINGS.shadowAlpha;
        if (!Number.isFinite(settings.highlightAlpha)) settings.highlightAlpha = DEFAULT_SETTINGS.highlightAlpha;
        return settings;
    }

    function isNodeVisible(node) {
        let current = node;
        while (current && typeof current === 'object') {
            if (current.visibility === false) return false;
            current = current.parent;
        }
        return true;
    }

    function selectedCubes() {
        const nodes = [];
        const seen = new Set();
        const push = node => {
            if (!node || seen.has(node.uuid)) return;
            seen.add(node.uuid);
            nodes.push(node);
        };
        if (typeof Group !== 'undefined' && Array.isArray(Group.selected)) {
            for (const group of Group.selected) push(group);
        }
        if (typeof Group !== 'undefined' && Array.isArray(Group.multi_selected)) {
            for (const group of Group.multi_selected) push(group);
        }
        for (const element of Outliner.selected || []) push(element);
        const cubes = new Map();
        const visit = node => {
            if (typeof Cube !== 'undefined' && node instanceof Cube) {
                cubes.set(node.uuid, node);
            } else if (typeof Group !== 'undefined' && node instanceof Group) {
                node.forEachChild(child => visit(child));
            }
        };
        for (const node of nodes) visit(node);
        return [...cubes.values()];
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

    function textureMetrics(texture) {
        const uvWidth = Math.max(1e-6, Number(texture.getUVWidth?.() ?? Project.texture_width ?? 16));
        const uvHeight = Math.max(1e-6, Number(texture.getUVHeight?.() ?? Project.texture_height ?? 16));
        const pixelWidth = Number(texture.width) || Number(texture.img?.naturalWidth) || 0;
        const pixelHeight = Number(texture.height) || Number(texture.img?.naturalHeight) || 0;
        return {
            uvWidth,
            uvHeight,
            pixelWidth,
            pixelHeight,
            ratioX: pixelWidth > 0 ? pixelWidth / uvWidth : 1,
            ratioY: pixelHeight > 0 ? pixelHeight / uvHeight : 1,
        };
    }

    function fibonacciSphere(count) {
        const directions = [];
        if (count <= 0) return directions;
        if (count === 1) return [new THREE.Vector3(0, 1, 0)];
        const increment = Math.PI * (3 - Math.sqrt(5));
        for (let i = 0; i < count; i++) {
            const y = 1 - ((i + .5) / count) * 2;
            const radius = Math.sqrt(Math.max(0, 1 - y * y));
            const phi = i * increment;
            directions.push(new THREE.Vector3(Math.cos(phi) * radius, y, Math.sin(phi) * radius));
        }
        return directions;
    }

    function makeCollider(cube) {
        const geometry = cube?.mesh?.geometry;
        if (!geometry) return null;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        const box = geometry.boundingBox;
        if (!box || box.isEmpty()) return null;
        cube.mesh.updateMatrixWorld(true);
        const matrix = cube.mesh.matrixWorld.clone();
        const inverse = matrix.clone().invert();
        const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
        const worldBox = box.clone().applyMatrix4(matrix);
        return { cube, box, matrix, inverse, normalMatrix, worldBox };
    }

    function faceNormalWorld(collider, faceKey) {
        const normal = FACE_NORMALS[faceKey] || FACE_NORMALS.south;
        return new THREE.Vector3(normal[0], normal[1], normal[2])
            .applyMatrix3(collider.normalMatrix)
            .normalize();
    }

    function faceInverseMatrix(face) {
        if (!face || typeof face.texelToLocalMatrix !== 'function' || !Array.isArray(face.uv)) return null;
        try {
            const matrix = face.texelToLocalMatrix([face.uv[0], face.uv[1]], [1, 1]);
            matrix.invert();
            return { matrix, u: face.uv[0], v: face.uv[1] };
        } catch (error) {
            return null;
        }
    }

    // Slab-method ray / oriented-box intersection. Writes the nearest hit into `best`.
    function rayColliderInto(collider, origin, direction, maxDistance, best, temps) {
        temps.ray.set(origin, direction).applyMatrix4(collider.inverse);
        const ray = temps.ray;
        const box = collider.box;
        let tMin = -Infinity, tMax = Infinity, axis = -1, sign = 0;
        let exitAxis = -1, exitSign = 0;
        for (let a = 0; a < 3; a++) {
            const o = a === 0 ? ray.origin.x : a === 1 ? ray.origin.y : ray.origin.z;
            const d = a === 0 ? ray.direction.x : a === 1 ? ray.direction.y : ray.direction.z;
            const min = a === 0 ? box.min.x : a === 1 ? box.min.y : box.min.z;
            const max = a === 0 ? box.max.x : a === 1 ? box.max.y : box.max.z;
            if (Math.abs(d) < 1e-9) {
                if (o < min || o > max) return null;
                continue;
            }
            let t1 = (min - o) / d;
            let t2 = (max - o) / d;
            let s = -1;
            if (t1 > t2) {
                const swap = t1;
                t1 = t2;
                t2 = swap;
                s = 1;
            }
            if (t1 > tMin) {
                tMin = t1;
                axis = a;
                sign = s;
            }
            if (t2 < tMax) {
                tMax = t2;
                exitAxis = a;
                exitSign = d > 0 ? 1 : -1;
            }
            if (tMin > tMax) return null;
        }
        if (tMax < 0) return null;
        const inside = tMin < 0;
        const t = inside ? tMax : tMin;
        ray.at(t, temps.localPoint);
        temps.worldPoint.copy(temps.localPoint).applyMatrix4(collider.matrix);
        const distance = temps.worldPoint.distanceTo(origin);
        if (distance > maxDistance + 1e-4 || distance >= best.distance) return null;

        let faceKey;
        let localNormal;
        const hitAxis = inside ? exitAxis : axis;
        const hitSign = inside ? exitSign : sign;
        if (hitAxis === 0) { faceKey = hitSign > 0 ? 'east' : 'west'; localNormal = [hitSign, 0, 0]; }
        else if (hitAxis === 1) { faceKey = hitSign > 0 ? 'up' : 'down'; localNormal = [0, hitSign, 0]; }
        else if (hitAxis === 2) { faceKey = hitSign > 0 ? 'south' : 'north'; localNormal = [0, 0, hitSign]; }
        else {
            // Degenerate case; choose the nearest boundary.
            const px = temps.localPoint.x, py = temps.localPoint.y, pz = temps.localPoint.z;
            const dx0 = Math.abs(px - box.min.x), dx1 = Math.abs(box.max.x - px);
            const dy0 = Math.abs(py - box.min.y), dy1 = Math.abs(box.max.y - py);
            const dz0 = Math.abs(pz - box.min.z), dz1 = Math.abs(box.max.z - pz);
            const distances = [dx0, dx1, dy0, dy1, dz0, dz1];
            const index = distances.indexOf(Math.min(...distances));
            const keys = ['west', 'east', 'down', 'up', 'north', 'south'];
            faceKey = keys[index];
            localNormal = FACE_NORMALS[faceKey].slice();
        }
        temps.normal.set(localNormal[0], localNormal[1], localNormal[2])
            .applyMatrix3(collider.normalMatrix)
            .normalize();

        best.distance = distance;
        best.cube = collider.cube;
        best.faceKey = faceKey;
        best.localPoint.copy(temps.localPoint);
        best.worldPoint.copy(temps.worldPoint);
        best.normal.copy(temps.normal);
        return best;
    }

    function makeTemps() {
        return {
            ray: new THREE.Ray(),
            localPoint: new THREE.Vector3(),
            worldPoint: new THREE.Vector3(),
            normal: new THREE.Vector3(),
            origin: new THREE.Vector3(),
            direction: new THREE.Vector3(),
            point: new THREE.Vector3(),
            planePoint: new THREE.Vector3(),
            relative: new THREE.Vector3(),
            best: {
                distance: Infinity,
                cube: null,
                faceKey: '',
                localPoint: new THREE.Vector3(),
                worldPoint: new THREE.Vector3(),
                normal: new THREE.Vector3(),
            },
        };
    }

    function getTextureImageData(texture, context) {
        if (context.images.has(texture)) return context.images.get(texture);
        let image = null;
        try {
            const width = texture.width || 0;
            const height = texture.height || 0;
            if (width > 0 && height > 0) {
                let ctx = texture.ctx;
                if (!ctx && texture.canvas?.getContext) ctx = texture.canvas.getContext('2d');
                if (ctx) {
                    image = { data: ctx.getImageData(0, 0, width, height).data, width, height };
                }
            }
        } catch (error) {
            image = null;
        }
        context.images.set(texture, image);
        return image;
    }

    function hitAlpha(best, context, settings) {
        if (!settings.sampleTransparency) return 1;
        const face = best.cube?.faces?.[best.faceKey];
        if (!face) return 1;
        const texture = face.getTexture?.();
        if (!texture) return 1;
        if ((texture.frameCount || 1) > 1) return 1;
        const image = getTextureImageData(texture, context);
        if (!image) return 1;
        let inverse = context.faceInverses.get(best.cube.uuid + ':' + best.faceKey);
        if (inverse === undefined) {
            inverse = faceInverseMatrix(face);
            context.faceInverses.set(best.cube.uuid + ':' + best.faceKey, inverse);
        }
        if (!inverse) return 1;
        context.temps.relative.copy(best.localPoint).applyMatrix4(inverse.matrix);
        const u = inverse.u + context.temps.relative.x;
        const v = inverse.v + context.temps.relative.y;
        const metrics = context.metrics.get(texture) || textureMetrics(texture);
        context.metrics.set(texture, metrics);
        const px = Math.floor(u * metrics.ratioX);
        const py = Math.floor(v * metrics.ratioY);
        if (px < 0 || py < 0 || px >= image.width || py >= image.height) return 1;
        return image.data[(py * image.width + px) * 4 + 3] / 255;
    }

    function rayHitsGround(origin, direction, maxDistance, context) {
        if (!context.groundPlane) return false;
        context.temps.ray.set(origin, direction);
        const hit = context.temps.ray.intersectPlane(context.groundPlane, context.temps.planePoint);
        return Boolean(hit) && context.temps.planePoint.distanceTo(origin) <= maxDistance;
    }

    function sampleFaceTexel(job, x, y, settings, context) {
        const u = (x + .5) / job.metrics.ratioX;
        const v = (y + .5) / job.metrics.ratioY;
        if (u < job.minU - 1e-6 || u > job.maxU + 1e-6 || v < job.minV - 1e-6 || v > job.maxV + 1e-6) {
            return null;
        }
        const localPoint = job.face.UVToLocal([u, v]);
        if (!localPoint) return null;
        context.temps.point.copy(localPoint).applyMatrix4(job.cube.mesh.matrixWorld);
        const point = context.temps.point;
        const normal = job.normal;
        const samples = settings.samples;
        const uniform = context.uniformDirections;
        const best = context.temps.best;
        const origin = context.temps.origin;
        const direction = context.temps.direction;
        let blocked = 0;
        let backface = 0;

        for (let i = 0; i < samples; i++) {
            if (settings.sampleMethod === 'random') {
                direction.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
                if (direction.lengthSq() < 1e-8) direction.set(0, 1, 0);
                else direction.normalize();
            } else {
                direction.copy(uniform[i % uniform.length]);
            }
            const maxDistance = direction.dot(normal) >= 0 ? settings.shadowSize : settings.highlightSize;
            origin.copy(point).addScaledVector(normal, settings.offset);
            best.distance = Infinity;
            best.cube = null;
            for (const collider of job.candidates) {
                rayColliderInto(collider, origin, direction, maxDistance, best, context.temps);
            }
            if (best.cube) {
                blocked += settings.sampleTransparency ? hitAlpha(best, context, settings) : 1;
                if (direction.dot(best.normal) > 0) backface++;
            } else if (settings.groundPlane && rayHitsGround(origin, direction, maxDistance, context)) {
                blocked += 1;
            }
        }

        const accessibility = clamp(1 - blocked / samples, 0, 1);
        const backfaceRatio = samples > 0 ? backface / samples : 0;
        let weight;
        let color;
        if (accessibility < 0.5) {
            weight = Math.pow(2 * (0.5 - accessibility), settings.shadowGamma);
            color = context.shadowColor;
        } else {
            weight = Math.pow(2 * (accessibility - 0.5), settings.highlightGamma);
            color = context.highlightColor;
        }
        weight = clamp(weight, 0, 1);
        const alpha = color.a * weight;
        if (alpha <= 0.001) return null;
        return { r: color.r, g: color.g, b: color.b, a: alpha, backface: backfaceRatio };
    }

    function buildJobs(targetCubes, collidersByCube, settings) {
        const jobs = [];
        const textures = new Set();
        const bakedFaceKeys = new Set();
        for (const cube of targetCubes) {
            const collider = collidersByCube.get(cube.uuid);
            if (!collider) continue;
            const selected = selectedFacesFor(cube);
            for (const faceKey of FACE_KEYS) {
                if (selected.size && !selected.has(faceKey)) continue;
                const face = cube.faces?.[faceKey];
                if (!face || face.enabled === false) continue;
                const texture = face.getTexture?.();
                if (!texture) continue;
                const metrics = textureMetrics(texture);
                if (!metrics.pixelWidth || !metrics.pixelHeight) continue;
                const uv = face.uv;
                if (!Array.isArray(uv) || uv.length !== 4) continue;
                const minU = Math.min(uv[0], uv[2]);
                const maxU = Math.max(uv[0], uv[2]);
                const minV = Math.min(uv[1], uv[3]);
                const maxV = Math.max(uv[1], uv[3]);
                if (maxU - minU <= 1e-6 || maxV - minV <= 1e-6) continue;
                const x0 = Math.max(0, Math.floor(minU * metrics.ratioX));
                const x1 = Math.min(metrics.pixelWidth, Math.ceil(maxU * metrics.ratioX));
                const y0 = Math.max(0, Math.floor(minV * metrics.ratioY));
                const y1 = Math.min(metrics.pixelHeight, Math.ceil(maxV * metrics.ratioY));
                if (x1 <= x0 || y1 <= y0) continue;
                if (typeof face.UVToLocal !== 'function') continue;
                const normal = faceNormalWorld(collider, faceKey);
                const maxRay = Math.max(settings.shadowSize, settings.highlightSize) + settings.offset + 1;
                const expanded = collider.worldBox.clone().expandByScalar(maxRay);
                const candidates = [];
                for (const other of collidersByCube.values()) {
                    if (other.worldBox.intersectsBox(expanded)) candidates.push(other);
                }
                jobs.push({
                    cube,
                    collider,
                    face,
                    faceKey,
                    texture,
                    metrics,
                    minU,
                    maxU,
                    minV,
                    maxV,
                    x0,
                    x1,
                    y0,
                    y1,
                    normal,
                    candidates,
                });
                textures.add(texture);
                bakedFaceKeys.add(cube.uuid + ':' + faceKey);
            }
        }
        return { jobs, textures, bakedFaceKeys };
    }

    function markForeignPixels(cubes, targetTextures, bakedFaceKeys) {
        const foreign = new Map();
        for (const texture of targetTextures) foreign.set(texture, new Set());
        for (const cube of cubes) {
            for (const faceKey of FACE_KEYS) {
                if (bakedFaceKeys.has(cube.uuid + ':' + faceKey)) continue;
                const face = cube.faces?.[faceKey];
                if (!face || face.enabled === false) continue;
                const texture = face.getTexture?.();
                if (!texture || !targetTextures.has(texture)) continue;
                const uv = face.uv;
                if (!Array.isArray(uv) || uv.length !== 4) continue;
                const metrics = textureMetrics(texture);
                if (!metrics.pixelWidth || !metrics.pixelHeight) continue;
                const minU = Math.min(uv[0], uv[2]);
                const maxU = Math.max(uv[0], uv[2]);
                const minV = Math.min(uv[1], uv[3]);
                const maxV = Math.max(uv[1], uv[3]);
                if (maxU - minU <= 1e-6 || maxV - minV <= 1e-6) continue;
                const x0 = Math.max(0, Math.floor(minU * metrics.ratioX));
                const x1 = Math.min(metrics.pixelWidth, Math.ceil(maxU * metrics.ratioX));
                const y0 = Math.max(0, Math.floor(minV * metrics.ratioY));
                const y1 = Math.min(metrics.pixelHeight, Math.ceil(maxV * metrics.ratioY));
                const set = foreign.get(texture);
                if (!set) continue;
                for (let x = x0; x < x1; x++) {
                    for (let y = y0; y < y1; y++) set.add(x + ',' + y);
                }
            }
        }
        return foreign;
    }

    function yieldToUI() {
        return new Promise(resolve => setTimeout(resolve, 0));
    }

    async function bake(input, hooks = {}) {
        if (!Project || !Modes.edit) {
            return { ok: false, error: '请先打开工程并进入编辑模式。' };
        }
        const settings = normalizeSettings(input);
        if (typeof Cube === 'undefined' || !Cube.all) {
            return { ok: false, error: '当前工程不支持方块模型。' };
        }
        const visibleCubes = Cube.all.filter(cube => isNodeVisible(cube) && cube.mesh?.geometry);
        if (!visibleCubes.length) {
            return { ok: false, error: '场景中没有可见方块。' };
        }

        // Keep box UV face rectangles in sync with uv_offset / mirror_uv.
        for (const cube of visibleCubes) {
            if (cube.box_uv) cube.preview_controller?.updateUV?.(cube);
        }
        if (typeof Canvas !== 'undefined' && Canvas.scene?.updateMatrixWorld) {
            Canvas.scene.updateMatrixWorld(true);
        } else {
            for (const cube of visibleCubes) cube.mesh.updateMatrixWorld(true);
        }

        const colliders = [];
        const collidersByCube = new Map();
        let groundMinY = Infinity;
        for (const cube of visibleCubes) {
            const collider = makeCollider(cube);
            if (!collider) continue;
            colliders.push(collider);
            collidersByCube.set(cube.uuid, collider);
            if (Number.isFinite(collider.worldBox.min.y)) groundMinY = Math.min(groundMinY, collider.worldBox.min.y);
        }
        if (!colliders.length) {
            return { ok: false, error: '场景中没有可用的方块几何体。' };
        }

        let targetCubes;
        if (settings.scope === 'all') {
            targetCubes = visibleCubes.filter(cube => collidersByCube.has(cube.uuid));
        } else {
            targetCubes = selectedCubes()
                .filter(cube => collidersByCube.has(cube.uuid))
                .filter(isNodeVisible);
            if (!targetCubes.length) {
                return { ok: false, error: '没有选中可见方块。你也可以把烘焙范围改为“全部可见方块”。' };
            }
        }

        const { jobs, textures, bakedFaceKeys } = buildJobs(targetCubes, collidersByCube, settings);
        if (!jobs.length) {
            return { ok: false, error: '选中方块没有可烘焙的带贴图面。' };
        }
        for (const texture of textures) {
            const name = texture.name || texture.uuid || '未命名贴图';
            if (texture.layers_enabled) {
                return { ok: false, error: `贴图「${name}」启用了图层编辑，暂不支持方块 AO 烘焙。请先合并图层。` };
            }
            if ((texture.frameCount || 1) > 1) {
                return { ok: false, error: `贴图「${name}」是动画贴图，暂不支持方块 AO 烘焙。` };
            }
            if (!texture.width || !texture.height) {
                return { ok: false, error: `贴图「${name}」尚未加载完成。` };
            }
        }

        const foreign = settings.skipShared ? markForeignPixels(visibleCubes, textures, bakedFaceKeys) : null;
        const context = {
            images: new Map(),
            metrics: new Map(),
            faceInverses: new Map(),
            temps: makeTemps(),
            uniformDirections: settings.sampleMethod === 'uniform' ? fibonacciSphere(settings.samples) : [],
            shadowColor: { ...hexToRgb(settings.shadowColor), a: settings.shadowAlpha },
            highlightColor: { ...hexToRgb(settings.highlightColor), a: settings.highlightAlpha },
            groundPlane: settings.groundPlane && Number.isFinite(groundMinY)
                ? new THREE.Plane(new THREE.Vector3(0, 1, 0), -(groundMinY - 1))
                : null,
        };

        const totalPixels = jobs.reduce((sum, job) => sum + (job.x1 - job.x0) * (job.y1 - job.y0), 0);
        const bakeStart = performance.now();
        let processed = 0;
        let skippedShared = 0;
        let lastYield = performance.now();
        const results = new Map();
        for (const texture of textures) results.set(texture, new Map());

        for (const job of jobs) {
            const resultMap = results.get(job.texture);
            const foreignSet = foreign?.get(job.texture);
            for (let x = job.x0; x < job.x1; x++) {
                for (let y = job.y0; y < job.y1; y++) {
                    const key = x + ',' + y;
                    if (foreignSet && foreignSet.has(key)) {
                        skippedShared++;
                    } else {
                        const sample = sampleFaceTexel(job, x, y, settings, context);
                        if (sample) {
                            const existing = resultMap.get(key);
                            if (!existing || sample.backface > existing.backface || (sample.backface === existing.backface && sample.a > existing.a)) {
                                resultMap.set(key, sample);
                            }
                        }
                    }
                    processed++;
                    if (processed % 32 === 0 && performance.now() - lastYield > 24) {
                        lastYield = performance.now();
                        if (hooks.isCancelled?.()) return { ok: false, cancelled: true };
                        hooks.onProgress?.(processed / totalPixels, { processed, total: totalPixels });
                        await yieldToUI();
                    }
                }
            }
            if (hooks.isCancelled?.()) return { ok: false, cancelled: true };
            hooks.onProgress?.(processed / totalPixels, { processed, total: totalPixels });
        }
        if (hooks.isCancelled?.()) return { ok: false, cancelled: true };

        // Apply the overlays inside one undoable texture edit.
        const paintedTextures = [...results.entries()].filter(([, pixels]) => pixels.size > 0);
        let paintedPixels = 0;
        if (paintedTextures.length) {
            const textureList = paintedTextures.map(([texture]) => texture);
            Undo.initEdit({ textures: textureList, bitmap: true });
            try {
                for (const [texture, pixels] of paintedTextures) {
                    texture.edit?.(canvas => {
                        const ctx = canvas.getContext('2d');
                        const source = settings.retainTransparency
                            ? ctx.getImageData(0, 0, canvas.width, canvas.height)
                            : null;
                        for (const [key, color] of pixels) {
                            const comma = key.indexOf(',');
                            const px = Number(key.slice(0, comma));
                            const py = Number(key.slice(comma + 1));
                            if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
                            if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue;
                            let alpha = color.a;
                            if (source) alpha *= source.data[(py * canvas.width + px) * 4 + 3] / 255;
                            if (alpha <= 0.001) continue;
                            ctx.fillStyle = `rgba(${color.r},${color.g},${color.b},${alpha})`;
                            ctx.fillRect(px, py, 1, 1);
                            paintedPixels++;
                        }
                    }, { no_undo: true });
                }
                Undo.finishEdit('烘焙方块环境光遮蔽', { textures: textureList, bitmap: true });
            } catch (error) {
                Undo.cancelEdit(true);
                return { ok: false, error: error?.message || String(error) };
            }
        }

        Canvas.updateAllUVs?.();
        Canvas.updatePixelGrid?.();
        Canvas.updateAll?.();
        hooks.onProgress?.(1, { processed: totalPixels, total: totalPixels });

        return {
            ok: true,
            scope: settings.scope,
            cubes: targetCubes.length,
            faces: jobs.length,
            textures: paintedTextures.length,
            pixels: paintedPixels,
            skippedShared,
            samples: settings.samples,
            sampleMethod: settings.sampleMethod,
            timeMs: Math.round(performance.now() - bakeStart),
        };
    }

    function loadSettings() {
        try {
            const raw = localStorage.getItem(SETTINGS_KEY);
            if (!raw) return { ...DEFAULT_SETTINGS };
            return normalizeSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(raw) });
        } catch (error) {
            return { ...DEFAULT_SETTINGS };
        }
    }

    function saveSettings(settings) {
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify({
                scope: settings.scope,
                samples: settings.samples,
                sampleMethod: settings.sampleMethod,
                shadowSize: settings.shadowSize,
                highlightSize: settings.highlightSize,
                shadowColor: settings.shadowColor,
                shadowAlpha: settings.shadowAlpha,
                shadowGamma: settings.shadowGamma,
                highlightColor: settings.highlightColor,
                highlightAlpha: settings.highlightAlpha,
                highlightGamma: settings.highlightGamma,
                groundPlane: settings.groundPlane,
                retainTransparency: settings.retainTransparency,
                sampleTransparency: settings.sampleTransparency,
                skipShared: settings.skipShared,
                offset: settings.offset,
            }));
        } catch (error) {
            // Ignore storage failures.
        }
    }

    function formatDuration(milliseconds) {
        const seconds = Math.max(0, Math.floor(milliseconds / 1000));
        const minutes = Math.floor(seconds / 60);
        const rest = seconds % 60;
        return minutes > 0 ? `${minutes}分${rest}秒` : `${rest}秒`;
    }

    async function runBakeWithProgress(settings) {
        const startTime = performance.now();
        let cancelled = false;
        const progressDialog = new Dialog('cube_bake_ao_progress', {
            title: '正在烘焙方块环境光遮蔽',
            progress_bar: { progress: 0 },
            cancel_on_click_outside: false,
            singleButton: true,
            buttons: ['Cancel'],
            onCancel() {
                cancelled = true;
            },
        });
        progressDialog.show();
        let lastTitleUpdate = 0;
        let result;
        try {
            result = await bake(settings, {
                isCancelled: () => cancelled,
                onProgress(progress) {
                    Blockbench.setProgress?.(progress);
                    progressDialog.progress_bar?.setProgress?.(progress);
                    const now = performance.now();
                    if (now - lastTitleUpdate > 500) {
                        lastTitleUpdate = now;
                        const title = progressDialog.object?.querySelector('.dialog_title');
                        if (title) {
                            const elapsed = now - startTime;
                            const remaining = progress > .02 ? (elapsed / progress) - elapsed : 0;
                            title.textContent = progress >= 1
                                ? '正在写入贴图…'
                                : `正在烘焙方块环境光遮蔽（约剩 ${formatDuration(remaining)}）`;
                        }
                    }
                },
            });
        } catch (error) {
            result = { ok: false, error: error?.message || String(error) };
        } finally {
            progressDialog.hide();
            Blockbench.setProgress?.(0);
        }
        if (result.cancelled) {
            Blockbench.showQuickMessage('已取消方块 AO 烘焙。', 2200);
        } else if (!result.ok) {
            Blockbench.showQuickMessage(result.error || '方块 AO 烘焙失败。', 3600);
        } else {
            Blockbench.showQuickMessage(
                `方块 AO 完成：${result.cubes} 个方块 · ${result.faces} 个面 · ${result.pixels} 个像素` +
                `${result.skippedShared ? ` · 跳过共享像素 ${result.skippedShared}` : ''} · ${formatDuration(performance.now() - startTime)}`,
                3400
            );
        }
        return result;
    }

    function openBakeDialog() {
        if (!Project || !Modes.edit) {
            Blockbench.showQuickMessage('请先打开工程并进入编辑模式。', 2400);
            return;
        }
        const stored = loadSettings();
        const hasSelection = selectedCubes().length > 0;
        const initial = { ...stored, scope: hasSelection ? stored.scope : 'all' };
        const dialog = new Dialog('cube_bake_ao_settings', {
            title: '方块环境光遮蔽烘焙',
            width: 600,
            form: {
                scope: {
                    label: '烘焙范围',
                    type: 'inline_select',
                    options: { selection: '选中方块', all: '全部可见方块' },
                    value: initial.scope,
                    description: '“选中方块”包含选中组内的子方块；若方块有选中的面，则只烘焙选中的面。',
                },
                highlight_color: {
                    label: '高光颜色',
                    type: 'color',
                    value: initial.highlightColor,
                    description: '暴露边缘/受光区域的叠加颜色。',
                },
                highlight_alpha: {
                    label: '高光透明度',
                    type: 'range',
                    min: 0, max: 1, step: .01,
                    value: initial.highlightAlpha,
                },
                highlight_gamma: {
                    label: '高光柔和度',
                    type: 'range',
                    min: .2, max: 2, step: .1,
                    value: initial.highlightGamma,
                    description: '越低对比越强，越高过渡越柔和。',
                },
                highlight_size: {
                    label: '高光检测距离',
                    type: 'number',
                    min: 1, max: 64, step: 1,
                    value: initial.highlightSize,
                    description: '向方块内部检测遮挡的射线长度，影响边缘高光的范围。',
                },
                shadow_color: {
                    label: '阴影颜色',
                    type: 'color',
                    value: initial.shadowColor,
                    description: '缝隙、凹陷、角落的叠加颜色。',
                },
                shadow_alpha: {
                    label: '阴影透明度',
                    type: 'range',
                    min: 0, max: 1, step: .01,
                    value: initial.shadowAlpha,
                },
                shadow_gamma: {
                    label: '阴影柔和度',
                    type: 'range',
                    min: .2, max: 2, step: .1,
                    value: initial.shadowGamma,
                    description: '越高阴影越柔和，越低阴影越硬。',
                },
                shadow_size: {
                    label: '阴影检测距离',
                    type: 'number',
                    min: 1, max: 64, step: 1,
                    value: initial.shadowSize,
                    description: '向方块外部检测遮挡的射线长度，影响遮蔽范围。',
                },
                samples: {
                    label: '每像素采样数',
                    type: 'number',
                    min: 10, max: 4096, step: 10,
                    value: initial.samples,
                    description: '越高越平滑，也越慢。方块模型建议 64–256。',
                },
                sample_method: {
                    label: '采样方式',
                    type: 'inline_select',
                    options: { random: 'Random', uniform: 'Uniform' },
                    value: initial.sampleMethod,
                    description: 'Random 更自然但低采样时噪点多；Uniform 在低采样时更平滑。',
                },
                ground_plane: {
                    label: '模拟地面',
                    type: 'checkbox',
                    value: initial.groundPlane,
                    description: '在模型最低点下方模拟地面，产生接触阴影。',
                },
                retain_transparency: {
                    label: '保留贴图透明度',
                    type: 'checkbox',
                    value: initial.retainTransparency,
                    description: '仅在原有像素不透明的地方叠加 AO，透明区域保持不变。',
                },
                sample_transparency: {
                    label: '采样贴图透明度',
                    type: 'checkbox',
                    value: initial.sampleTransparency,
                    description: '射线命中半透明像素时按透明度透光，更准确但更慢。',
                },
                skip_shared: {
                    label: '跳过与其他面共享的 UV 像素',
                    type: 'checkbox',
                    value: initial.skipShared,
                    description: '避免烘焙选中部件时把 AO 画到共享同一 UV 的其他部件上。',
                },
                offset: {
                    label: '射线起点偏移',
                    type: 'number',
                    min: .01, max: 1, step: .01,
                    value: initial.offset,
                    description: '射线从表面向外偏移的距离。太小可能自遮挡，太大可能漏掉细节。',
                },
            },
            buttons: ['Confirm', 'Restore Defaults', 'Cancel'],
            async onConfirm(form) {
                dialog.hide();
                const settings = normalizeSettings({
                    scope: form.scope,
                    samples: form.samples,
                    sampleMethod: form.sample_method,
                    shadowSize: form.shadow_size,
                    highlightSize: form.highlight_size,
                    shadowColor: colorToHex(form.shadow_color),
                    shadowAlpha: form.shadow_alpha,
                    shadowGamma: form.shadow_gamma,
                    highlightColor: colorToHex(form.highlight_color),
                    highlightAlpha: form.highlight_alpha,
                    highlightGamma: form.highlight_gamma,
                    groundPlane: form.ground_plane,
                    retainTransparency: form.retain_transparency,
                    sampleTransparency: form.sample_transparency,
                    skipShared: form.skip_shared,
                    offset: form.offset,
                });
                saveSettings(settings);
                await runBakeWithProgress(settings);
                return false;
            },
            onButton(index) {
                if (index === 1) {
                    try { localStorage.removeItem(SETTINGS_KEY); } catch (error) { /* ignore */ }
                    dialog.hide();
                    setTimeout(openBakeDialog, 30);
                }
            },
        });
        dialog.show();
    }

    let action = null;
    let mcpQueueEntry = null;
    const mcpDisposers = [];

    function installMcpBridge() {
        if (typeof globalThis === 'undefined') return;
        if (globalThis.MCP_QUEUE == null) globalThis.MCP_QUEUE = [];
        if (!Array.isArray(globalThis.MCP_QUEUE)) return;
        const entry = {
            plugin: 'cube_baked_ambient_occlusion',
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
                        console.warn('[cube_baked_ambient_occlusion] MCP 工具注册失败', error);
                    }
                };
                register({
                    name: 'cube_baked_ambient_occlusion_run',
                    description: '为基岩版实体方块模型烘焙环境光遮蔽（AO），把阴影/高光直接叠加到方块贴图上。支持逐面 UV、盒式 UV、旋转/镜像、透明贴图、选中方块或全部可见方块。',
                    parameters: mcp.z.object({
                        scope: mcp.z.enum(['selection', 'all']).default('selection').describe('selection 只烘焙选中方块；all 烘焙全部可见方块'),
                        samples: mcp.z.number().int().min(10).max(4096).default(128).describe('每像素采样数，越高越平滑也越慢'),
                        sampleMethod: mcp.z.enum(['random', 'uniform']).default('uniform').describe('采样方式'),
                        shadowSize: mcp.z.number().min(1).max(64).default(16).describe('阴影检测射线长度'),
                        highlightSize: mcp.z.number().min(1).max(64).default(8).describe('高光检测射线长度'),
                        shadowColor: mcp.z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#240b37').describe('阴影叠加色'),
                        shadowAlpha: mcp.z.number().min(0).max(1).default(.45).describe('阴影透明度'),
                        shadowGamma: mcp.z.number().min(.2).max(2).default(1).describe('阴影柔和度'),
                        highlightColor: mcp.z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#e7e6b8').describe('高光叠加色'),
                        highlightAlpha: mcp.z.number().min(0).max(1).default(.25).describe('高光透明度'),
                        highlightGamma: mcp.z.number().min(.2).max(2).default(.5).describe('高光柔和度'),
                        groundPlane: mcp.z.boolean().default(true).describe('是否模拟地面接触阴影'),
                        retainTransparency: mcp.z.boolean().default(true).describe('是否保留贴图原有透明度'),
                        sampleTransparency: mcp.z.boolean().default(false).describe('是否按贴图透明度计算遮挡（更慢）'),
                        skipShared: mcp.z.boolean().default(false).describe('是否跳过与其他非烘焙面共享的 UV 像素'),
                        offset: mcp.z.number().min(.01).max(1).default(.05).describe('射线起点向外偏移'),
                    }),
                    annotations: { title: '烘焙方块环境光遮蔽' },
                    async execute(args) {
                        return json(await bake(args || {}));
                    },
                });
                try {
                    const dispose = mcp.exposeAction('bake_cube_ambient_occlusion', {
                        name: 'bake_cube_ambient_occlusion_panel',
                        description: '打开方块环境光遮蔽烘焙设置面板。',
                        annotations: { title: '方块环境光遮蔽烘焙' },
                    });
                    if (typeof dispose === 'function') mcpDisposers.push(dispose);
                } catch (error) {
                    console.warn('[cube_baked_ambient_occlusion] MCP 动作暴露失败', error);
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
            try { dispose(); } catch (error) { console.warn('[cube_baked_ambient_occlusion] MCP 工具注销失败', error); }
        }
    }

    if (typeof BBPlugin === 'undefined' && typeof Plugin === 'undefined') {
        if (typeof module !== 'undefined') {
            module.exports = {
                bake,
                normalizeSettings,
                DEFAULT_SETTINGS,
                fibonacciSphere,
                hexToRgb,
                colorToHex,
                clamp,
            };
        }
        return;
    }

    const host = typeof BBPlugin !== 'undefined' ? BBPlugin : Plugin;
    host.register('cube_baked_ambient_occlusion', {
        title: '方块环境光遮蔽烘焙',
        author: 'Codex',
        description: '专为基岩版实体方块模型设计的环境光遮蔽烘焙：解析方块面 UV 映射，向模型发射半球采样射线，把凹陷阴影与边缘高光叠加到贴图上。支持逐面/盒式 UV、旋转镜像、透明贴图、选中方块或全部可见方块。',
        version: '1.0.0',
        min_version: '5.2.0',
        variant: 'both',
        icon: 'cake',
        onload() {
            action = new Action('bake_cube_ambient_occlusion', {
                name: '烘焙方块环境光遮蔽',
                description: '为选中的方块模型烘焙 AO 到贴图。',
                icon: 'cake',
                condition: () => Project && Modes.edit,
                click: openBakeDialog,
            });
            MenuBar.addAction(action, 'filter');
            installMcpBridge();
            if (typeof window !== 'undefined') {
                window.CubeBakedAmbientOcclusion = {
                    bake,
                    open: openBakeDialog,
                    DEFAULT_SETTINGS,
                };
            }
        },
        onunload() {
            removeMcpBridge();
            action?.delete?.();
            action = null;
            if (typeof window !== 'undefined' && window.CubeBakedAmbientOcclusion) delete window.CubeBakedAmbientOcclusion;
        },
    });
})();
