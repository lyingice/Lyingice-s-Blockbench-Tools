(() => {
    'use strict';
    const PLUGIN_ID = 'polygon_cut_fill';
    const VERSION = '2.2.0';
    const FACE_KEYS = ['north', 'south', 'east', 'west', 'up', 'down'];
    const MAX_CUBES = 6000;

    const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
    const isNumber = value => Number.isFinite(Number(value));
    const radToDeg = value => value * 180 / Math.PI;
    const degToRad = value => value * Math.PI / 180;

    // ==================== 几何基础 ====================
    function polygonVertices(options) {
        const shape = options.shape === 'star' ? 'star' : 'polygon';
        const count = Math.max(3, Math.min(shape === 'star' ? 32 : 128, Math.round(Number(options.count) || 6)));
        const radius = Math.max(.01, Number(options.radius) || 4);
        const rotation = degToRad(Number(options.rotation) || 0) - Math.PI / 2;
        const vertices = [];
        if (shape === 'star') {
            const inner = clamp(Number(options.innerRadius) || radius * .45, .01, radius);
            const total = count * 2;
            for (let i = 0; i < total; i++) {
                const r = i % 2 === 0 ? radius : inner;
                const angle = rotation + i * Math.PI * 2 / total;
                vertices.push([Math.cos(angle) * r, Math.sin(angle) * r]);
            }
        } else {
            for (let i = 0; i < count; i++) {
                const angle = rotation + i * Math.PI * 2 / count;
                vertices.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
            }
        }
        return vertices;
    }

    function scaleVertices(vertices, scale) {
        return vertices.map(([x, y]) => [x * scale, y * scale]);
    }

    function pointInPolygon(x, y, vertices) {
        let inside = false;
        for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
            const [xi, yi] = vertices[i];
            const [xj, yj] = vertices[j];
            const intersect = ((yi > y) !== (yj > y))
                && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    function polygonBounds(vertices) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [x, y] of vertices) {
            minX = Math.min(minX, x); minY = Math.min(minY, y);
            maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        }
        return { minX, minY, maxX, maxY };
    }

    function polygonEdges(vertices) {
        return vertices.map((point, index) => [point, vertices[(index + 1) % vertices.length]]);
    }

    function buildInnerVertices(outer, innerRadius, outerRadius) {
        if (!(innerRadius > 0)) return null;
        const scale = clamp(innerRadius / outerRadius, 0, .98);
        return scaleVertices(outer, scale);
    }

    function buildVoxelCells(outer, inner, options) {
        const cellSize = Math.max(.01, Number(options.cellSize) || 1);
        const output = options.output === 'outline' ? 'outline' : options.output === 'ring' ? 'ring' : 'solid';
        const bounds = polygonBounds(outer);
        const startX = Math.floor(bounds.minX / cellSize) - 1;
        const endX = Math.ceil(bounds.maxX / cellSize) + 1;
        const startY = Math.floor(bounds.minY / cellSize) - 1;
        const endY = Math.ceil(bounds.maxY / cellSize) + 1;
        const cells = [];
        for (let i = startX; i <= endX; i++) {
            for (let j = startY; j <= endY; j++) {
                const x = (i + .5) * cellSize;
                const y = (j + .5) * cellSize;
                const inOuter = pointInPolygon(x, y, outer);
                const inInner = inner ? pointInPolygon(x, y, inner) : false;
                const inside = output === 'ring'
                    ? inOuter && !inInner
                    : output === 'outline' && inner
                        ? inOuter && !inInner
                        : inOuter;
                if (inside) cells.push({ i, j, x, y });
            }
        }
        if (output === 'outline') {
            const set = new Set(cells.map(cell => cell.i + ',' + cell.j));
            const boundary = cells.filter(cell => {
                const neighbors = [
                    (cell.i + 1) + ',' + cell.j,
                    (cell.i - 1) + ',' + cell.j,
                    cell.i + ',' + (cell.j + 1),
                    cell.i + ',' + (cell.j - 1),
                ];
                return neighbors.some(key => !set.has(key));
            });
            return { cells: boundary, count: boundary.length };
        }
        return { cells, count: cells.length };
    }

    function buildEdgeSpecs(outer, inner, options) {
        const edges = polygonEdges(outer);
        if (inner) edges.push(...polygonEdges(inner));
        const barWidth = Math.max(.05, Number(options.barWidth) || 1);
        return edges.map(([a, b]) => {
            const dx = b[0] - a[0], dy = b[1] - a[1];
            return {
                mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
                length: Math.hypot(dx, dy),
                angle: Math.atan2(dy, dx),
                barWidth,
            };
        });
    }

    // ==================== 方块规格 ====================
    function map2DTo3D(u, v, plane, center) {
        if (plane === 'xz') return [center[0] + u, center[1], center[2] + v];
        if (plane === 'yz') return [center[0], center[1] + u, center[2] + v];
        return [center[0] + u, center[1] + v, center[2]];
    }

    function voxelCubeSpec(cell, options) {
        const size = options.cellSize;
        const thickness = Math.max(.01, Number(options.thickness) || 1);
        const center = map2DTo3D(cell.x, cell.y, options.plane, options.center);
        const dimensions = options.plane === 'xz'
            ? [size, thickness, size]
            : options.plane === 'yz'
                ? [thickness, size, size]
                : [size, size, thickness];
        return { center, size: dimensions, rotation: [0, 0, 0] };
    }

    function edgeCubeSpec(edge, options) {
        const thickness = Math.max(.01, Number(options.thickness) || 1);
        const overlap = clamp(Number(options.overlap) || 0, 0, 2);
        const length = edge.length + edge.barWidth * overlap;
        let size, rotation;
        if (options.plane === 'xz') {
            size = [length, thickness, edge.barWidth];
            rotation = [0, -radToDeg(edge.angle), 0];
        } else if (options.plane === 'yz') {
            size = [edge.barWidth, length, thickness];
            rotation = [radToDeg(edge.angle), 0, 0];
        } else {
            size = [length, edge.barWidth, thickness];
            rotation = [0, 0, radToDeg(edge.angle)];
        }
        return {
            center: map2DTo3D(edge.mid[0], edge.mid[1], options.plane, options.center),
            size,
            rotation,
        };
    }

    function inPlaneBoxSpec(width, height, thickness, angleDeg, plane, center) {
        let size, rotation;
        if (plane === 'xz') {
            size = [width, thickness, height];
            rotation = [0, -angleDeg, 0];
        } else if (plane === 'yz') {
            size = [thickness, width, height];
            rotation = [angleDeg, 0, 0];
        } else {
            size = [width, height, thickness];
            rotation = [0, 0, angleDeg];
        }
        return { center: center.slice(), size, rotation };
    }

    // Reproduces Shape Generator's overlapping rotated slabs for octagons / hexadecagons.
    function buildOverlappingBoxes(options) {
        const sides = options.shape === 'hexadecagon' ? 16 : 8;
        const radius = Math.max(.05, Number(options.radius) || 4);
        const acrossFlats = 2 * radius * Math.cos(Math.PI / sides);
        const side = 2 * radius * Math.sin(Math.PI / sides);
        const offset = Number(options.rotation) || 0;
        const angles = sides === 8
            ? [0, 45]
            : [-45, -22.5, 0, 22.5, 45];
        const secondAngles = sides === 8
            ? [0, 45]
            : [-22.5, 0, 22.5];
        const boxes = [];
        for (const angle of angles) {
            boxes.push({ width: side, height: acrossFlats, angle: angle + offset });
        }
        for (const angle of secondAngles) {
            boxes.push({ width: acrossFlats, height: side, angle: angle + offset });
        }
        return boxes;
    }

    function buildOverlappingPolygonSpecs(options) {
        return buildOverlappingBoxes(options).map(box =>
            inPlaneBoxSpec(box.width, box.height, options.thickness, box.angle, options.plane, options.center)
        );
    }

    // ==================== 贴图/面 ====================
    function preferredTexture() {
        if (typeof Texture !== 'undefined' && Texture.selected) return Texture.selected;
        try {
            if (typeof UVEditor !== 'undefined' && UVEditor.texture) return UVEditor.texture;
        } catch (error) { /* ignore */ }
        return (typeof Texture !== 'undefined' && Texture.all?.[0]) || null;
    }

    function createSolidTexture(color, size = 16) {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, size, size);
        const texture = new Texture({ name: `Poly_${Date.now().toString(36)}.png` }).fromDataURL(canvas.toDataURL());
        texture.uv_width = size;
        texture.uv_height = size;
        return texture;
    }

    function makeFaceData(texture, uvRect) {
        const faces = {};
        for (const key of FACE_KEYS) {
            faces[key] = texture
                ? { uv: uvRect.slice(), texture: texture.uuid }
                : { uv: [0, 0, 0, 0], texture: null };
        }
        return faces;
    }

    function cloneFaceData(faces) {
        const result = {};
        for (const key of FACE_KEYS) {
            const face = faces[key] || {};
            result[key] = {
                uv: Array.isArray(face.uv) ? face.uv.slice(0, 4) : [0, 0, 0, 0],
                rotation: Number(face.rotation) || 0,
                texture: face.texture ?? null,
                uv_size: Array.isArray(face.uv_size) ? face.uv_size.slice(0, 2) : undefined,
                enabled: face.enabled !== false,
                cullface: face.cullface || '',
                tint: face.tint ?? -1,
                material_name: face.material_name,
            };
        }
        return result;
    }

    function faceTemplateFromCube(cube) {
        if (cube.box_uv) cube.preview_controller?.updateUV?.(cube);
        const faces = {};
        for (const key of FACE_KEYS) {
            const face = cube.faces?.[key];
            if (!face) continue;
            faces[key] = cloneFaceData({ [key]: face })[key];
        }
        return faces;
    }

    function uniqueGroupName(base) {
        const names = new Set((typeof Group !== 'undefined' ? Group.all : []).map(group => group.name));
        let name = base || 'Polygon';
        let index = 1;
        while (names.has(name)) name = `${base}.${String(index++).padStart(3, '0')}`;
        return name;
    }

    function currentGroup() {
        try {
            return typeof getCurrentGroup === 'function' ? getCurrentGroup() : null;
        } catch (error) {
            return null;
        }
    }

    function addCubeToParent(cube, parent) {
        if (parent && typeof Group !== 'undefined' && parent instanceof Group) cube.addTo(parent);
        return cube.init();
    }

    function createGeneratedCube(spec, name, parent, faces) {
        const half = spec.size.map(value => value / 2);
        const cube = new Cube({
            name,
            box_uv: false,
            autouv: 0,
            origin: spec.center.slice(),
            from: spec.center.map((value, index) => value - half[index]),
            to: spec.center.map((value, index) => value + half[index]),
            rotation: spec.rotation.slice(),
            faces: cloneFaceData(faces),
        });
        return addCubeToParent(cube, parent);
    }

    // ==================== 视口幽灵预览 ====================
    let viewPreview = null;
    let viewPreviewTimer = null;
    let activeToolDialog = null;

    function closeActiveToolDialog() {
        stopPointPicking();
        if (pointPanel) {
            closePointPanel();
            return;
        }
        if (activeToolDialog) {
            try { activeToolDialog.close(); } catch (error) { /* ignore */ }
            activeToolDialog = null;
        }
        clearPointOverlay();
        clearViewPreview();
        pointToolState = null;
    }

    function previewSupported() {
        return typeof THREE !== 'undefined'
            && typeof THREE.Group === 'function'
            && typeof THREE.BoxGeometry === 'function'
            && typeof THREE.Mesh === 'function'
            && typeof THREE.MeshBasicMaterial === 'function'
            && typeof THREE.Matrix4 === 'function'
            && typeof THREE.Euler === 'function'
            && typeof Canvas !== 'undefined'
            && Canvas.scene;
    }

    function clearViewPreview() {
        if (!viewPreview) return;
        const preview = viewPreview;
        viewPreview = null;
        if (preview.group.parent) preview.group.parent.remove(preview.group);
        preview.group.traverse(node => {
            if (node.geometry) node.geometry.dispose();
        });
        preview.materials.forEach(material => material.dispose());
    }

    function scheduleViewPreview(callback) {
        if (viewPreviewTimer) clearTimeout(viewPreviewTimer);
        viewPreviewTimer = setTimeout(() => {
            viewPreviewTimer = null;
            callback();
        }, 100);
    }

    function showViewPreview(groups) {
        clearViewPreview();
        if (!previewSupported()) return;
        const root = new THREE.Group();
        root.name = 'pcf_view_preview';
        root.no_export = true;
        root.renderOrder = 900;
        root.raycast = function () {};
        const materials = [];
        let count = 0;
        const maxPreviewBoxes = 2000;
        for (const groupSpec of groups) {
            if (count >= maxPreviewBoxes) break;
            const wireframe = Boolean(groupSpec.wireframe
                && typeof THREE.LineSegments === 'function'
                && typeof THREE.EdgesGeometry === 'function'
                && typeof THREE.LineBasicMaterial === 'function');
            const material = wireframe
                ? new THREE.LineBasicMaterial({
                    color: groupSpec.color,
                    transparent: true,
                    opacity: groupSpec.opacity ?? .9,
                    depthTest: false,
                    depthWrite: false,
                })
                : new THREE.MeshBasicMaterial({
                    color: groupSpec.color,
                    transparent: true,
                    opacity: groupSpec.opacity ?? .35,
                    depthWrite: false,
                    side: THREE.DoubleSide,
                });
            materials.push(material);
            for (const spec of groupSpec.specs) {
                if (count >= maxPreviewBoxes) break;
                const size = spec.size
                    ? spec.size.slice()
                    : [
                        Math.abs(spec.to[0] - spec.from[0]),
                        Math.abs(spec.to[1] - spec.from[1]),
                        Math.abs(spec.to[2] - spec.from[2]),
                    ];
                if (size.some(value => !(value > 1e-6))) continue;
                const center = spec.center
                    ? spec.center.slice()
                    : [
                        (spec.from[0] + spec.to[0]) / 2,
                        (spec.from[1] + spec.to[1]) / 2,
                        (spec.from[2] + spec.to[2]) / 2,
                    ];
                const origin = spec.origin ? spec.origin.slice() : center;
                const rotation = spec.rotation || [0, 0, 0];
                const holder = new THREE.Group();
                if (spec.matrix) {
                    holder.matrixAutoUpdate = false;
                    holder.matrix.copy(spec.matrix);
                } else {
                    holder.position.set(origin[0], origin[1], origin[2]);
                    holder.rotation.order = typeof Format !== 'undefined' && Format.euler_order ? Format.euler_order : 'XYZ';
                    holder.rotation.set(degToRad(rotation[0]), degToRad(rotation[1]), degToRad(rotation[2]));
                }
                const geometry = new THREE.BoxGeometry(size[0], size[1], size[2]);
                if (wireframe) {
                    const edges = new THREE.EdgesGeometry(geometry);
                    geometry.dispose();
                    const line = new THREE.LineSegments(edges, material);
                    line.position.set(center[0] - origin[0], center[1] - origin[1], center[2] - origin[2]);
                    line.no_export = true;
                    line.renderOrder = 901;
                    line.raycast = function () {};
                    holder.add(line);
                } else {
                    const mesh = new THREE.Mesh(geometry, material);
                    mesh.position.set(center[0] - origin[0], center[1] - origin[1], center[2] - origin[2]);
                    mesh.no_export = true;
                    mesh.renderOrder = 901;
                    mesh.raycast = function () {};
                    holder.add(mesh);
                }
                root.add(holder);
                count++;
            }
        }
        if (!root.children.length) {
            materials.forEach(material => material.dispose());
            return;
        }
        viewPreview = { group: root, materials };
        Canvas.scene.add(root);
    }

    function parentUsesAbsolutePosition(parent) {
        try {
            return parent?.getTypeBehavior?.('use_absolute_position') !== false;
        } catch (error) {
            return true;
        }
    }

    function sceneLocalMatrix(worldMatrix) {
        try {
            if (typeof Canvas !== 'undefined' && Canvas.scene?.matrixWorld && typeof THREE !== 'undefined') {
                Canvas.scene.updateMatrixWorld?.(true);
                return Canvas.scene.matrixWorld.clone().invert().multiply(worldMatrix);
            }
        } catch (error) { /* ignore */ }
        return typeof worldMatrix?.clone === 'function' ? worldMatrix.clone() : worldMatrix;
    }

    function previewMatrixForCube(center, rotation, parent) {
        const matrix = new THREE.Matrix4();
        let usesWorld = false;
        if (parent?.mesh?.matrixWorld && Array.isArray(parent.origin) && parentUsesAbsolutePosition(parent)) {
            parent.mesh.updateWorldMatrix?.(true, false);
            const offset = center.map((value, axis) => value - parent.origin[axis]);
            matrix.copy(parent.mesh.matrixWorld).multiply(new THREE.Matrix4().makeTranslation(offset[0], offset[1], offset[2]));
            usesWorld = true;
        } else {
            matrix.makeTranslation(center[0], center[1], center[2]);
        }
        if (rotation && (rotation[0] || rotation[1] || rotation[2])) {
            const euler = new THREE.Euler(
                degToRad(rotation[0]),
                degToRad(rotation[1]),
                degToRad(rotation[2]),
                typeof Format !== 'undefined' && Format.euler_order ? Format.euler_order : 'XYZ'
            );
            matrix.multiply(new THREE.Matrix4().makeRotationFromEuler(euler));
        }
        return usesWorld ? sceneLocalMatrix(matrix) : matrix;
    }

    // ==================== 点式预览/拾取 ====================
    let pointOverlay = null;
    let pointToolState = null;
    let pointPickState = null;

    function clearPointOverlay() {
        if (!pointOverlay) return;
        const overlay = pointOverlay;
        pointOverlay = null;
        if (overlay.group.parent) overlay.group.parent.remove(overlay.group);
        overlay.group.traverse(node => {
            if (node.geometry) node.geometry.dispose();
        });
        overlay.materials.forEach(material => material.dispose?.());
    }

    function showPointOverlay(cube, faceKey, points) {
        clearPointOverlay();
        if (!cube || !points?.length || !previewSupported()) return;
        if (typeof THREE.BufferGeometry !== 'function' || typeof THREE.Line !== 'function'
            || typeof THREE.SphereGeometry !== 'function' || typeof THREE.LineBasicMaterial !== 'function') return;
        const info = pointFaceInfo(cube, faceKey);
        const group = new THREE.Group();
        group.name = 'pcf_point_overlay';
        group.no_export = true;
        group.renderOrder = 950;
        group.raycast = function () {};
        const pointMaterial = new THREE.MeshBasicMaterial({
            color: 0xffd166,
            transparent: true,
            opacity: .95,
            depthTest: false,
            depthWrite: false,
        });
        const lineMaterial = new THREE.LineBasicMaterial({
            color: 0x52d9ff,
            transparent: true,
            opacity: .95,
            depthTest: false,
            depthWrite: false,
        });
        const radius = clamp(Math.min(info.width, info.height) * .035, .12, .8);
        const worldPoints = points.map(point => {
            const [x, y, z] = localPointToProject(info, point.u, point.v);
            return new THREE.Vector3(x, y, z);
        });
        for (const worldPoint of worldPoints) {
            const geometry = new THREE.SphereGeometry(radius, 10, 8);
            const mesh = new THREE.Mesh(geometry, pointMaterial);
            mesh.position.copy(worldPoint);
            mesh.renderOrder = 952;
            mesh.raycast = function () {};
            mesh.no_export = true;
            group.add(mesh);
        }
        if (worldPoints.length >= 2) {
            const linePoints = worldPoints.slice();
            if (worldPoints.length >= 3) linePoints.push(worldPoints[0].clone());
            const geometry = new THREE.BufferGeometry().setFromPoints(linePoints);
            const line = new THREE.Line(geometry, lineMaterial);
            line.renderOrder = 951;
            line.raycast = function () {};
            line.no_export = true;
            group.add(line);
        }
        pointOverlay = { group, materials: [pointMaterial, lineMaterial] };
        Canvas.scene.add(group);
    }

    function showPlaneOverlay(cube, points, polygon) {
        clearPointOverlay();
        if (!cube || !points?.length || !previewSupported()) return;
        if (typeof THREE.SphereGeometry !== 'function' || typeof THREE.LineBasicMaterial !== 'function'
            || typeof THREE.BufferGeometry !== 'function' || typeof THREE.Line !== 'function') return;
        const bounds = cubeBounds(cube);
        const size = Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]);
        const radius = clamp(size * .035, .12, .8);
        const colors = [0xffd166, 0x52d9ff, 0xffa94d];
        const group = new THREE.Group();
        group.name = 'pcf_plane_overlay';
        group.no_export = true;
        group.renderOrder = 950;
        group.raycast = function () {};
        const materials = [];
        points.forEach((point, index) => {
            const material = new THREE.MeshBasicMaterial({
                color: colors[index % colors.length],
                transparent: true,
                opacity: .98,
                depthTest: false,
                depthWrite: false,
            });
            materials.push(material);
            const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 10, 8), material);
            mesh.position.set(point[0], point[1], point[2]);
            mesh.renderOrder = 953;
            mesh.raycast = function () {};
            mesh.no_export = true;
            group.add(mesh);
        });
        const linePoints = points.map(point => new THREE.Vector3(point[0], point[1], point[2]));
        if (linePoints.length >= 2) {
            const closed = linePoints.slice();
            if (linePoints.length >= 3) closed.push(linePoints[0].clone());
            const geometry = new THREE.BufferGeometry().setFromPoints(closed);
            const material = new THREE.LineBasicMaterial({
                color: 0xffffff,
                transparent: true,
                opacity: .85,
                depthTest: false,
                depthWrite: false,
            });
            materials.push(material);
            const line = new THREE.Line(geometry, material);
            line.renderOrder = 952;
            line.raycast = function () {};
            line.no_export = true;
            group.add(line);
        }
        if (Array.isArray(polygon) && polygon.length >= 3) {
            const outline = polygon.map(point => new THREE.Vector3(point[0], point[1], point[2]));
            outline.push(outline[0].clone());
            const geometry = new THREE.BufferGeometry().setFromPoints(outline);
            const material = new THREE.LineBasicMaterial({
                color: 0x9be7ff,
                transparent: true,
                opacity: .95,
                depthTest: false,
                depthWrite: false,
            });
            materials.push(material);
            const line = new THREE.Line(geometry, material);
            line.renderOrder = 954;
            line.raycast = function () {};
            line.no_export = true;
            group.add(line);
        }
        pointOverlay = { group, materials };
        Canvas.scene.add(group);
    }

    function pointPreviewMatrix(cube) {
        try {
            if (cube?.mesh?.matrixWorld && typeof THREE !== 'undefined') {
                cube.mesh.updateWorldMatrix?.(true, false);
                return sceneLocalMatrix(cube.mesh.matrixWorld.clone());
            }
        } catch (error) { /* ignore */ }
        return null;
    }

    function pointViewDirection() {
        try {
            if (typeof THREE === 'undefined' || typeof Canvas === 'undefined' || !Canvas.scene
                || typeof Preview === 'undefined' || !Preview.selected?.camera) return null;
            const camera = Preview.selected.camera;
            if (typeof camera.getWorldDirection !== 'function') return null;
            camera.updateMatrixWorld?.(true);
            Canvas.scene.updateMatrixWorld?.(true);
            const worldDirection = camera.getWorldDirection(new THREE.Vector3());
            const inverse = Canvas.scene.matrixWorld.clone().invert();
            const localDirection = worldDirection.clone().transformDirection(inverse).normalize();
            return [localDirection.x, localDirection.y, localDirection.z];
        } catch (error) {
            return null;
        }
    }

    function readPointOptions() {
        return {
            mode: readValue('pcf_point_mode', 'plane'),
            face: readValue('pcf_point_face', 'south'),
            operation: readValue('pcf_point_op', 'outside'),
            planeOperation: readValue('pcf_plane_op', 'both'),
            step: readNumber('pcf_point_step', 1),
            snap: readNumber('pcf_point_snap', 1),
            thickness: readNumber('pcf_point_thickness', 2),
            remapUV: readChecked('pcf_point_remap'),
            live: readChecked('pcf_point_preview_live'),
            wireframe: readChecked('pcf_point_preview_wire'),
        };
    }

    function updatePointVisibility() {
        const mode = readValue('pcf_point_mode', 'plane');
        const planeSection = document.getElementById('pcf_plane_section');
        const faceSection = document.getElementById('pcf_face_section');
        if (planeSection) planeSection.style.display = mode === 'plane' ? '' : 'none';
        if (faceSection) faceSection.style.display = mode === 'face' ? '' : 'none';
        const row = document.getElementById('pcf_point_thickness_row');
        if (row) row.style.display = mode === 'face' && readValue('pcf_point_op', 'outside') === 'add' ? '' : 'none';
        const viewButton = document.getElementById('pcf_point_view');
        if (viewButton) viewButton.style.display = mode === 'plane' ? '' : 'none';
        const planeInfo = document.getElementById('pcf_plane_info');
        if (planeInfo) planeInfo.style.display = mode === 'plane' ? '' : 'none';
    }

    function pointCanvasLayout(info, canvas) {
        const width = canvas.width || 340;
        const height = canvas.height || 240;
        const pad = 28;
        const scale = Math.max(1e-6, Math.min(
            (width - pad * 2) / Math.max(info.width, 1e-6),
            (height - pad * 2) / Math.max(info.height, 1e-6)
        ));
        return {
            width,
            height,
            pad,
            scale,
            ox: (width - info.width * scale) / 2,
            oy: (height - info.height * scale) / 2,
        };
    }

    function drawPointCanvas(built, options) {
        const canvas = document.getElementById('pcf_point_canvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const width = canvas.width || 340;
        const height = canvas.height || 240;
        const cube = pointToolState?.cube;
        const faceKey = options?.face || 'south';
        const info = cube ? pointFaceInfo(cube, faceKey) : null;

        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = 'rgba(255,255,255,.035)';
        ctx.fillRect(0, 0, width, height);
        if (!info) {
            ctx.fillStyle = '#d9534f';
            ctx.font = '12px sans-serif';
            ctx.fillText('请先选中一个无旋转方块。', 12, 22);
            return;
        }
        const layout = pointCanvasLayout(info, canvas);
        const toCanvas = (u, v) => [
            layout.ox + u * layout.scale,
            layout.oy + (info.height - v) * layout.scale,
        ];
        const faceLeft = layout.ox;
        const faceTop = layout.oy;
        const faceWidth = info.width * layout.scale;
        const faceHeight = info.height * layout.scale;

        ctx.fillStyle = 'rgba(255,255,255,.055)';
        ctx.fillRect(faceLeft, faceTop, faceWidth, faceHeight);

        const gridStep = Math.max(options?.snap || 1, Math.max(info.width, info.height) / 24);
        ctx.strokeStyle = 'rgba(255,255,255,.10)';
        ctx.lineWidth = 1;
        for (let u = gridStep; u < info.width - 1e-6; u += gridStep) {
            const x = toCanvas(u, 0)[0];
            ctx.beginPath(); ctx.moveTo(x, faceTop); ctx.lineTo(x, faceTop + faceHeight); ctx.stroke();
        }
        for (let v = gridStep; v < info.height - 1e-6; v += gridStep) {
            const y = toCanvas(0, v)[1];
            ctx.beginPath(); ctx.moveTo(faceLeft, y); ctx.lineTo(faceLeft + faceWidth, y); ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(255,255,255,.45)';
        ctx.strokeRect(faceLeft, faceTop, faceWidth, faceHeight);

        const rectsFor = () => {
            if (!built?.ok) return [];
            if (built.operation === 'outside') return [{ specs: built.outsideSpecs, color: 'rgba(82,217,255,.26)' }];
            if (built.operation === 'inside') return [{ specs: built.insideSpecs, color: 'rgba(255,169,77,.26)' }];
            if (built.operation === 'both') return [
                { specs: built.outsideSpecs, color: 'rgba(82,217,255,.24)' },
                { specs: built.insideSpecs, color: 'rgba(255,169,77,.24)' },
            ];
            return [{ specs: built.specs, color: 'rgba(101,217,139,.28)' }];
        };
        for (const group of rectsFor()) {
            ctx.fillStyle = group.color;
            for (const spec of group.specs.slice(0, 2400)) {
                const [x0, y0] = toCanvas(spec.u0, spec.v1);
                const [x1, y1] = toCanvas(spec.u1, spec.v0);
                ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
            }
        }

        const points = built?.points || pointToolState?.points || [];
        if (points.length) {
            ctx.beginPath();
            points.forEach((point, index) => {
                const [x, y] = toCanvas(point.u, point.v);
                if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            });
            if (points.length >= 3) ctx.closePath();
            ctx.strokeStyle = 'rgba(82,217,255,.95)';
            ctx.lineWidth = 1.6;
            ctx.stroke();
            if (points.length >= 3) {
                ctx.fillStyle = 'rgba(82,217,255,.08)';
                ctx.fill();
            }
            ctx.font = '10px sans-serif';
            points.forEach((point, index) => {
                const [x, y] = toCanvas(point.u, point.v);
                ctx.beginPath();
                ctx.arc(x, y, index === 0 ? 4.2 : 3.4, 0, Math.PI * 2);
                ctx.fillStyle = index === 0 ? '#65d98b' : '#ffd166';
                ctx.fill();
                ctx.fillStyle = 'rgba(255,255,255,.75)';
                ctx.fillText(`P${index + 1}`, x + 6, y - 5);
            });
        }

        ctx.font = '10px sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,.45)';
        ctx.fillText('0,0', faceLeft, faceTop + faceHeight + 14);
        ctx.fillText(`${info.width}`, faceLeft + faceWidth - 12, faceTop + faceHeight + 14);
        ctx.fillText(`${info.height}`, faceLeft - 20, faceTop + 10);

        if (built && !built.ok) {
            ctx.fillStyle = 'rgba(217,83,79,.95)';
            ctx.font = '11px sans-serif';
            ctx.fillText(built.error || '无法生成预览', 10, 16);
        } else if (!points.length) {
            ctx.fillStyle = 'rgba(255,255,255,.6)';
            ctx.font = '11px sans-serif';
            ctx.fillText('在面上点击添加点，至少 3 个点；右键可撤销上一点。', 10, 16);
        }
    }

    function updatePointPreview() {
        if (!pointToolState?.cube) {
            clearViewPreview();
            clearPointOverlay();
            drawPointCanvas(null, null);
            return;
        }
        const options = readPointOptions();
        if (options.mode === 'plane') {
            updatePlanePreview(options);
        } else {
            updateFacePreview(options);
        }
    }

    function updateFacePreview(options) {
        const built = buildPointCutSpecs({
            cube: pointToolState.cube,
            face: options.face,
            points: pointToolState.points,
            operation: options.operation,
            step: options.step,
            snap: options.snap,
            thickness: options.thickness,
            remapUV: options.remapUV,
        });
        drawPointCanvas(built, options);
        showPointOverlay(pointToolState.cube, options.face, built.points || pointToolState.points);

        const status = document.getElementById('pcf_point_status');
        if (status) {
            const lastPoint = pointToolState.points[pointToolState.points.length - 1];
            status.textContent = `已选 ${pointToolState.points.length} 个点`
                + (lastPoint
                    ? ` · 最后一点 (${Number(lastPoint.u.toFixed(2))}, ${Number(lastPoint.v.toFixed(2))})`
                    : '');
        }
        const message = document.getElementById('pcf_point_message');
        if (message) {
            const needsMore = pointToolState.points.length < 3;
            message.textContent = needsMore
                ? '在面上点击添加点，至少需要 3 个点。'
                : (built.ok
                    ? (built.operation === 'add'
                        ? `将向外补 ${built.specs.length} 个方块。`
                        : `将生成 ${built.specs.length} 个方块（内部 ${built.insideCount} / 外部 ${built.outsideCount}）。`)
                    : (built.error || ''));
            message.style.color = built.ok || needsMore ? '' : '#d9534f';
        }

        if (!options.live || !built.ok) {
            clearViewPreview();
            return;
        }
        const matrix = pointPreviewMatrix(pointToolState.cube);
        const withMatrix = specs => matrix
            ? specs.map(spec => ({ ...spec, matrix }))
            : specs;
        const wireframe = options.wireframe && built.operation !== 'add';
        const opacity = wireframe ? .92 : .38;
        const groups = [];
        if (built.operation === 'outside') {
            groups.push({ specs: withMatrix(built.outsideSpecs), color: 0x52d9ff, opacity, wireframe });
        } else if (built.operation === 'inside') {
            groups.push({ specs: withMatrix(built.insideSpecs), color: 0xffa94d, opacity, wireframe });
        } else if (built.operation === 'both') {
            groups.push({ specs: withMatrix(built.outsideSpecs), color: 0x52d9ff, opacity, wireframe });
            groups.push({ specs: withMatrix(built.insideSpecs), color: 0xffa94d, opacity, wireframe });
        } else {
            groups.push({ specs: withMatrix(built.specs), color: 0x65d98b, opacity: .38, wireframe: false });
        }
        showViewPreview(groups.filter(group => group.specs.length));
    }

    function updatePlanePreview(options) {
        const cube = pointToolState.cube;
        const points = pointToolState.planePoints;
        const built = buildPlaneCutSpecs({
            cube,
            points,
            operation: options.planeOperation,
            step: options.step,
            remapUV: options.remapUV,
            viewDirection: pointToolState.planeViewDirection,
        });
        showPlaneOverlay(cube, points, built.ok ? built.planePolygon : null);

        const status = document.getElementById('pcf_point_status');
        if (status) status.textContent = `已选 ${points.length}/3 个点`;

        const info = document.getElementById('pcf_plane_info');
        if (info) {
            if (!points.length) {
                info.textContent = '点 2 个点 + 当前视角即可成面；点第 3 个点可锁定平面。';
                info.style.color = '';
            } else {
                const lines = points.map((point, index) =>
                    `P${index + 1} (${point.map(value => Number(value.toFixed(2))).join(', ')})`
                );
                if (built.ok) {
                    lines.push(`${points.length === 2 ? '2 点 · 当前视角成面' : '3 点锁定'} · 主法线 ${built.axisLabel} · 低侧 ${built.lowCount} 块 / 高侧 ${built.highCount} 块`);
                } else if (points.length >= 2) {
                    lines.push(built.error);
                } else {
                    lines.push('再点 1 个点 + 当前视角成面');
                }
                info.textContent = lines.join(' · ');
                info.style.color = built.ok || points.length < 2 ? '' : '#d9534f';
            }
        }

        const message = document.getElementById('pcf_point_message');
        if (message) {
            message.textContent = points.length < 2
                ? `点对点切面：还需要 ${2 - points.length} 个点。`
                : (built.ok
                    ? (points.length === 2
                        ? `2 点 + 当前视角已成面；点第 3 个点可锁定。将生成 ${built.specs.length} 个方块（低侧 ${built.lowCount} / 高侧 ${built.highCount}）。`
                        : `将生成 ${built.specs.length} 个方块（低侧 ${built.lowCount} / 高侧 ${built.highCount}）。`)
                    : (built.error || ''));
            message.style.color = built.ok || points.length < 2 ? '' : '#d9534f';
        }

        if (!options.live || !built.ok) {
            clearViewPreview();
            return;
        }
        const matrix = pointPreviewMatrix(cube);
        const withMatrix = specs => matrix
            ? specs.map(spec => ({ ...spec, matrix }))
            : specs;
        const wireframe = Boolean(options.wireframe);
        const opacity = wireframe ? .92 : .38;
        const operation = options.planeOperation === 'low' || options.planeOperation === 'high'
            ? options.planeOperation
            : 'both';
        const groups = [];
        if (operation === 'both' || operation === 'low') {
            groups.push({ specs: withMatrix(built.lowSpecs), color: 0x52d9ff, opacity, wireframe });
        }
        if (operation === 'both' || operation === 'high') {
            groups.push({ specs: withMatrix(built.highSpecs), color: 0xffa94d, opacity, wireframe });
        }
        showViewPreview(groups.filter(group => group.specs.length));
    }

    function stopPointPicking() {
        if (!pointPickState) return;
        const state = pointPickState;
        pointPickState = null;
        state.canvas?.removeEventListener('mousedown', state.down, true);
        state.canvas?.removeEventListener('pointerdown', state.pointerDown, true);
        state.canvas?.removeEventListener('contextmenu', state.context, true);
        state.canvas?.removeEventListener('click', state.click, true);
        document.removeEventListener('mouseup', state.up, true);
        document.removeEventListener('keydown', state.key, true);
        if (state.canvas?.style && state.previousCursor !== undefined) {
            state.canvas.style.cursor = state.previousCursor;
        }
        if (state.button) state.button.textContent = '从视口拾取点';
    }

    function startPointPicking() {
        if (!pointToolState?.cube) {
            Blockbench.showQuickMessage('请先选中一个方块。', 2200);
            return;
        }
        if (pointPickState) {
            stopPointPicking();
            return;
        }
        const canvas = (typeof Preview !== 'undefined' && Preview.selected?.canvas)
            || (typeof Canvas !== 'undefined' && Canvas.canvas)
            || null;
        if (!canvas) {
            Blockbench.showQuickMessage('当前视口不可用。', 2200);
            return;
        }
        const button = document.getElementById('pcf_point_pick');
        const down = event => {
            if (event.button !== 0 || !pointPickState) return;
            pointPickState.downX = event.clientX;
            pointPickState.downY = event.clientY;
            pointPickState.armed = true;
        };
        const click = event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
        };
        // 阻断 Preview 的 pointerdown 点选；不 preventDefault，保证后续 mousedown 仍能触发相机/拾取。
        const pointerDown = event => {
            event.stopPropagation();
        };
        const context = event => {
            event.preventDefault();
            event.stopPropagation();
        };
        const up = event => {
            if (event.button !== 0 || !pointPickState?.armed) return;
            pointPickState.armed = false;
            const rect = pointPickState.canvas.getBoundingClientRect();
            const inside = event.clientX >= rect.left - 2 && event.clientX <= rect.right + 2
                && event.clientY >= rect.top - 2 && event.clientY <= rect.bottom + 2;
            if (!inside) return;
            const distance = Math.hypot(event.clientX - pointPickState.downX, event.clientY - pointPickState.downY);
            if (distance <= 5) pickPointAtEvent(event);
        };
        const key = event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                stopPointPicking();
                Blockbench.showQuickMessage('已停止视口拾取。', 1800);
            }
        };
        pointPickState = {
            canvas, down, pointerDown, context, click, up, key, downX: 0, downY: 0, armed: false, button,
            previousCursor: canvas.style?.cursor,
        };
        if (canvas.style) canvas.style.cursor = 'crosshair';
        canvas.addEventListener('mousedown', down, true);
        canvas.addEventListener('pointerdown', pointerDown, true);
        canvas.addEventListener('contextmenu', context, true);
        canvas.addEventListener('click', click, true);
        document.addEventListener('mouseup', up, true);
        document.addEventListener('keydown', key, true);
        if (button) button.textContent = '停止拾取（Esc）';
        Blockbench.showQuickMessage('左键点击加点，左键拖动旋转视角。', 2600);
    }

    function raycastPointFace(event) {
        if (typeof THREE === 'undefined' || typeof Canvas === 'undefined' || !Canvas.scene
            || typeof Preview === 'undefined' || !Preview.selected) return null;
        const preview = Preview.selected;
        const canvas = preview.canvas;
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        if (!(rect.width > 0) || !(rect.height > 0)) return null;
        const info = pointFaceInfo(pointToolState.cube, readValue('pcf_point_face', 'south'));
        Canvas.scene.updateMatrixWorld?.(true);
        const center = localPointToProject(info, info.width / 2, info.height / 2);
        const worldPoint = new THREE.Vector3(center[0], center[1], center[2]).applyMatrix4(Canvas.scene.matrixWorld);
        const normal = new THREE.Vector3();
        normal.setComponent(info.config.axis, 1);
        normal.applyMatrix3(new THREE.Matrix3().getNormalMatrix(Canvas.scene.matrixWorld)).normalize();
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, worldPoint);
        const mouse = new THREE.Vector2(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            -((event.clientY - rect.top) / rect.height) * 2 + 1
        );
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(mouse, preview.camera);
        const hit = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
        if (!hit) return null;
        return Canvas.scene.worldToLocal(hit);
    }

    function pickPointAtEvent(event) {
        if (!pointToolState?.cube) return;
        if (readValue('pcf_point_mode', 'plane') === 'plane') {
            pickPlanePointAtEvent(event);
            return;
        }
        let hitPoint = null;
        let hitFace = null;
        try {
            if (typeof Preview !== 'undefined' && Preview.selected?.raycast) {
                const result = Preview.selected.raycast(event);
                if (result && result.type === 'element' && result.intersects?.length) {
                    const hit = result.intersects[0];
                    if (hit?.point) hitPoint = hit.point.clone();
                    if (result.element === pointToolState.cube) hitFace = result.face;
                }
            }
        } catch (error) { /* ignore */ }
        let project = null;
        if (hitPoint) {
            try { project = Canvas.scene.worldToLocal(hitPoint); } catch (error) { project = hitPoint; }
        } else {
            project = raycastPointFace(event);
        }
        if (!project) {
            Blockbench.showQuickMessage('没有点到模型或所选面，请换个位置点击。', 2400);
            return;
        }
        if (hitFace && POINT_FACES[hitFace] && !pointToolState.points.length) {
            pointToolState.face = hitFace;
            const select = document.getElementById('pcf_point_face');
            if (select) select.value = hitFace;
        }
        const info = pointFaceInfo(pointToolState.cube, readValue('pcf_point_face', pointToolState.face));
        project.setComponent(info.config.axis, info.planeCoord);
        const local = projectPointToLocal(info, [project.x, project.y, project.z]);
        if (local.u < -0.5 || local.u > info.width + 0.5 || local.v < -0.5 || local.v > info.height + 0.5) {
            Blockbench.showQuickMessage('这个点在切面范围外，请在方块面上点选。', 2200);
            return;
        }
        const snap = Math.max(0, Number(readNumber('pcf_point_snap', 1)) || 0);
        const u = snap > 1e-6 ? snapFaceLocal(local.u, info.width, snap) : clamp(local.u, 0, info.width);
        const v = snap > 1e-6 ? snapFaceLocal(local.v, info.height, snap) : clamp(local.v, 0, info.height);
        if (pointToolState.points.length >= 64) {
            Blockbench.showQuickMessage('最多 64 个点。', 2200);
            return;
        }
        pointToolState.points.push({ u, v });
        pointToolState.face = info.faceKey;
        updatePointPreview();
    }

    function closestPointOnSegment3(point, a, b) {
        const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const lengthSq = dot3(ab, ab);
        if (lengthSq < 1e-12) return a.slice();
        const t = clamp(dot3([point[0] - a[0], point[1] - a[1], point[2] - a[2]], ab) / lengthSq, 0, 1);
        return [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
    }

    function snapPlanePick(point, cube, stepValue) {
        const snap = Math.max(0, Number(stepValue) || 0);
        if (snap <= 1e-6) return point.slice();
        const threshold = Math.max(.75, snap * 1.5);
        if (cube) {
            const bounds = cubeBounds(cube);
            const corners = [];
            for (let index = 0; index < 8; index++) {
                corners.push([
                    index & 1 ? bounds.max[0] : bounds.min[0],
                    index & 2 ? bounds.max[1] : bounds.min[1],
                    index & 4 ? bounds.max[2] : bounds.min[2],
                ]);
            }
            let best = null;
            let bestDistance = threshold;
            for (const corner of corners) {
                const current = distance3(point, corner);
                if (current < bestDistance) {
                    bestDistance = current;
                    best = corner;
                }
            }
            if (best) return best.slice();
            let bestEdge = null;
            let bestEdgeDistance = threshold * .8;
            for (let index = 0; index < 8; index++) {
                for (let bit = 0; bit < 3; bit++) {
                    if (index & (1 << bit)) continue;
                    const current = closestPointOnSegment3(point, corners[index], corners[index | (1 << bit)]);
                    const currentDistance = distance3(point, current);
                    if (currentDistance < bestEdgeDistance) {
                        bestEdgeDistance = currentDistance;
                        bestEdge = current;
                    }
                }
            }
            if (bestEdge) return bestEdge;
        }
        return point.map(value => Math.round(value / snap) * snap);
    }

    function raycastPlaneFallback(event) {
        if (typeof THREE === 'undefined' || typeof Canvas === 'undefined' || !Canvas.scene
            || typeof Preview === 'undefined' || !Preview.selected || !pointToolState?.cube) return null;
        const preview = Preview.selected;
        const camera = preview.camera;
        const canvas = preview.canvas;
        if (!camera || !canvas || typeof camera.getWorldDirection !== 'function') return null;
        const rect = canvas.getBoundingClientRect();
        if (!(rect.width > 0) || !(rect.height > 0)) return null;
        Canvas.scene.updateMatrixWorld?.(true);
        const bounds = cubeBounds(pointToolState.cube);
        const center = [0, 1, 2].map(axis => (bounds.min[axis] + bounds.max[axis]) / 2);
        const worldCenter = new THREE.Vector3(center[0], center[1], center[2]).applyMatrix4(Canvas.scene.matrixWorld);
        const direction = new THREE.Vector3();
        camera.getWorldDirection(direction);
        if (direction.lengthSq() < 1e-9) return null;
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(direction.normalize(), worldCenter);
        const mouse = new THREE.Vector2(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            -((event.clientY - rect.top) / rect.height) * 2 + 1
        );
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(mouse, camera);
        const hit = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
        if (!hit) return null;
        return Canvas.scene.worldToLocal(hit);
    }

    function pickPlanePointAtEvent(event) {
        if (!pointToolState?.cube) return;
        let hitPoint = null;
        let hitCube = null;
        try {
            if (typeof Preview !== 'undefined' && Preview.selected?.raycast) {
                const result = Preview.selected.raycast(event);
                if (result && result.type === 'element' && result.intersects?.length) {
                    const hit = result.intersects[0];
                    if (hit?.point) hitPoint = hit.point.clone();
                    if (typeof Cube !== 'undefined' && result.element instanceof Cube) hitCube = result.element;
                }
            }
        } catch (error) { /* ignore */ }
        let project = null;
        if (hitPoint) {
            try { project = Canvas.scene.worldToLocal(hitPoint); } catch (error) { project = hitPoint; }
        } else {
            project = raycastPlaneFallback(event);
        }
        if (!project) {
            Blockbench.showQuickMessage('没有点到模型或空白平面，请换个位置点击。', 2400);
            return;
        }
        const point = snapPlanePick(
            [project.x, project.y, project.z],
            hitCube,
            readNumber('pcf_point_snap', 1)
        );
        if (pointToolState.planePoints.length >= 3) {
            Blockbench.showQuickMessage('已经选了 3 个点；撤销上一点或清空后再加。', 2600);
            return;
        }
        pointToolState.planePoints.push(point);
        if (pointToolState.planePoints.length === 2) {
            pointToolState.planeViewDirection = pointViewDirection();
        }
        updatePointPreview();
    }

    // ==================== 多边形生成 ====================
    function normalizeGenerateOptions(input = {}) {
        const shape = ['polygon', 'star', 'octagon', 'hexadecagon'].includes(input.shape) ? input.shape : 'polygon';
        const fixedCount = shape === 'octagon' ? 8 : shape === 'hexadecagon' ? 16 : null;
        const output = ['solid', 'ring', 'outline', 'edges'].includes(input.output) ? input.output : 'solid';
        const plane = ['xy', 'xz', 'yz'].includes(input.plane) ? input.plane : 'xy';
        return {
            shape,
            output,
            count: fixedCount || clamp(Math.round(Number(input.count) || 6), 3, shape === 'star' ? 32 : 128),
            radius: Math.max(.05, Number(input.radius) || 4),
            innerRadius: Math.max(0, Number(input.innerRadius) || 0),
            rotation: Number(input.rotation) || 0,
            cellSize: Math.max(.01, Number(input.cellSize) || 1),
            thickness: Math.max(.01, Number(input.thickness) || 1),
            barWidth: Math.max(.05, Number(input.barWidth) || 1),
            overlap: clamp(Number(input.overlap) || 0, 0, 2),
            plane,
            center: Array.isArray(input.center) && input.center.length === 3
                ? input.center.map(value => Number(value) || 0)
                : [0, 16, 0],
            textureMode: ['auto', 'current', 'none'].includes(input.textureMode) ? input.textureMode : 'auto',
            color: /^#[0-9a-fA-F]{6}$/.test(input.color || '') ? input.color : '#8d8d96',
            uvRect: Array.isArray(input.uvRect) && input.uvRect.length === 4
                ? input.uvRect.map(value => Number(value) || 0)
                : [0, 0, 4, 4],
            groupName: String(input.groupName || '').trim() || 'Polygon',
        };
    }

    function buildPolygonParts(options) {
        const outer = polygonVertices(options);
        const inner = buildInnerVertices(outer, options.innerRadius, options.radius);
        const preset = options.shape === 'octagon' || options.shape === 'hexadecagon';
        if (preset && options.output === 'solid') {
            const specs = buildOverlappingPolygonSpecs(options);
            return { specs, outer, inner: null, count: specs.length };
        }
        if (preset) {
            const specs = buildEdgeSpecs(outer, null, options);
            return { specs: specs.map(edge => edgeCubeSpec(edge, options)), outer, inner: null, count: specs.length };
        }
        if (options.output === 'ring' && !inner) {
            return { error: '空心环需要设置内半径（小于外半径）。' };
        }
        if (options.output === 'edges') {
            const specs = buildEdgeSpecs(outer, inner, options);
            return { specs: specs.map(edge => edgeCubeSpec(edge, options)), outer, inner, count: specs.length };
        }
        const result = buildVoxelCells(outer, inner, options);
        if (!result.count) return { error: '该参数下没有生成任何格子，请检查半径/格子尺寸。' };
        return {
            specs: result.cells.map(cell => voxelCubeSpec(cell, options)),
            cells: result.cells,
            outer,
            inner,
            count: result.count,
        };
    }

    function generatePolygon(input = {}) {
        if (!Project || !Modes.edit) return { ok: false, error: '请先打开工程并进入编辑模式。' };
        const options = normalizeGenerateOptions(input);
        const preset = options.shape === 'octagon' || options.shape === 'hexadecagon';
        if (!preset && options.output !== 'edges') {
            const estimate = Math.PI * options.radius * options.radius / (options.cellSize * options.cellSize);
            if (estimate > MAX_CUBES * 4) {
                return { ok: false, error: '格子尺寸相对半径太小，预计方块数量过多。请增大格子尺寸或缩小半径。' };
            }
        }
        const part = buildPolygonParts(options);
        if (part.error) return { ok: false, error: part.error };
        if (!part.specs.length) return { ok: false, error: '没有可生成的方块。' };
        if (part.specs.length > MAX_CUBES) {
            return { ok: false, error: `将生成 ${part.specs.length} 个方块，超过安全上限 ${MAX_CUBES}。请增大格子尺寸、减少边数或缩小半径。` };
        }

        let texture = null;
        let newTexture = null;
        let uvRect = options.uvRect;
        if (options.textureMode === 'auto') {
            newTexture = createSolidTexture(options.color);
            texture = newTexture;
            uvRect = [0, 0, 16, 16];
        } else if (options.textureMode === 'current') {
            texture = preferredTexture();
            if (!texture) return { ok: false, error: '当前没有可用贴图。请选择“自动纯色”或先加载贴图。' };
            uvRect = options.uvRect;
        }

        const aspects = {
            outliner: true,
            elements: [],
            groups: [],
            selection: true,
            textures: newTexture ? [newTexture] : [],
            bitmap: Boolean(newTexture),
        };
        Undo.initEdit(aspects);
        const cubes = [];
        let root = null;
        try {
            if (newTexture) {
                newTexture.add(false);
                newTexture.select();
            }
            root = new Group({
                name: uniqueGroupName(options.groupName || `Polygon_${options.shape === 'star' ? 'Star' : 'Poly'}`),
                origin: options.center.slice(),
            });
            const parent = currentGroup();
            if (parent) root.addTo(parent);
            root.init();
            const faces = makeFaceData(texture, uvRect);
            part.specs.forEach((spec, index) => {
                cubes.push(createGeneratedCube(spec, `${root.name}_${index + 1}`, root, faces));
            });
            aspects.elements = cubes;
            aspects.groups = [root];
            Undo.finishEdit('生成多边形', aspects);
        } catch (error) {
            Undo.cancelEdit(true);
            return { ok: false, error: error?.message || String(error) };
        }
        Canvas.updateAll?.();
        return {
            ok: true,
            cubes: cubes.length,
            group: root?.name,
            shape: options.shape,
            output: options.output,
            plane: options.plane,
            texture: texture?.name || null,
            count: part.count,
        };
    }

    // ==================== 选择/UV 重映射 ====================
    function collectSelectedCubes() {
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

        const cubes = new Map();
        const visit = node => {
            if (typeof Cube !== 'undefined' && node instanceof Cube) cubes.set(node.uuid, node);
            else if (typeof Group !== 'undefined' && node instanceof Group) node.forEachChild(child => visit(child));
        };
        for (const node of nodes) visit(node);
        return [...cubes.values()];
    }

    function axisAligned(node) {
        let current = node;
        while (current && typeof current === 'object') {
            if (Array.isArray(current.rotation) && current.rotation.some(value => Math.abs(value) > 1e-6)) return false;
            current = current.parent;
        }
        return true;
    }

    function nodeVisible(node) {
        let current = node;
        while (current && typeof current === 'object') {
            if (current.visibility === false) return false;
            current = current.parent;
        }
        return true;
    }

    function captureCube(cube, remapUV) {
        if (cube.box_uv && remapUV) cube.preview_controller?.updateUV?.(cube);
        return {
            from: cube.from.slice(),
            to: cube.to.slice(),
            origin: cube.origin.slice(),
            boxUV: Boolean(cube.box_uv),
            faces: FACE_KEYS.map(key => ({
                key,
                uv: cube.faces[key].uv.slice(0, 4),
                rotation: Number(cube.faces[key].rotation) || 0,
                texture: cube.faces[key].texture ?? null,
                enabled: cube.faces[key].enabled !== false,
                cullface: cube.faces[key].cullface || '',
                tint: cube.faces[key].tint ?? -1,
                material_name: cube.faces[key].material_name,
            })),
            faceObjects: FACE_KEYS.map(key => cube.faces[key]),
        };
    }

    function axisOfVector(vector) {
        const absolute = [Math.abs(vector.x), Math.abs(vector.y), Math.abs(vector.z)];
        const axis = absolute.indexOf(Math.max(...absolute));
        const second = Math.max(...absolute.filter((_, index) => index !== axis));
        if (second > Math.max(1e-6, absolute[axis] * .08)) return null;
        return { axis, sign: Math.sign(vector.getComponent(axis)) || 1 };
    }

    function remapFaceUV(face, originalFrom, originalTo, pieceFrom, pieceTo) {
        if (typeof face.UVToLocal !== 'function') return null;
        const uv = face.uv;
        if (!Array.isArray(uv) || uv.length !== 4) return null;
        const p0 = face.UVToLocal([uv[0], uv[1]]);
        const pU = face.UVToLocal([uv[2], uv[1]]);
        const pV = face.UVToLocal([uv[0], uv[3]]);
        const dirU = pU.clone().sub(p0);
        const dirV = pV.clone().sub(p0);
        const axisU = axisOfVector(dirU);
        const axisV = axisOfVector(dirV);
        if (!axisU || !axisV) return null;

        const fraction = axis => {
            const originalLow = Math.min(originalFrom[axis], originalTo[axis]);
            const originalHigh = Math.max(originalFrom[axis], originalTo[axis]);
            const size = originalHigh - originalLow;
            if (size <= 1e-6) return [0, 1];
            const pieceLow = Math.min(pieceFrom[axis], pieceTo[axis]);
            const pieceHigh = Math.max(pieceFrom[axis], pieceTo[axis]);
            return [(pieceLow - originalLow) / size, (pieceHigh - originalLow) / size];
        };

        const [u0, u1] = fraction(axisU.axis);
        const [v0, v1] = fraction(axisV.axis);
        // Keep the original UV rectangle's corner order. A negative axis sign means
        // uv[0] corresponds to the local maximum, so the fractions are mirrored.
        const remapRange = (sign, start, end, f0, f1) => sign > 0
            ? [start + (end - start) * clamp(f0, 0, 1), start + (end - start) * clamp(f1, 0, 1)]
            : [start + (end - start) * (1 - clamp(f1, 0, 1)), start + (end - start) * (1 - clamp(f0, 0, 1))];
        const [uA, uB] = remapRange(axisU.sign, uv[0], uv[2], u0, u1);
        const [vA, vB] = remapRange(axisV.sign, uv[1], uv[3], v0, v1);
        return [uA, vA, uB, vB];
    }

    function computePieceFaces(original, piece, cutFaceKey, remapUV) {
        const faces = {};
        FACE_KEYS.forEach((key, index) => {
            const data = original.faces[index];
            let uv = data.uv.slice();
            const rotation = data.rotation;
            if (remapUV) {
                if (key === cutFaceKey) {
                    uv = data.uv.slice();
                } else {
                    const remapped = remapFaceUV(original.faceObjects[index], original.from, original.to, piece.from, piece.to);
                    if (remapped) uv = remapped;
                }
            }
            faces[key] = {
                uv,
                rotation,
                texture: data.texture,
                uv_size: [uv[2] - uv[0], uv[3] - uv[1]],
                enabled: data.enabled !== false,
                // 切块内部面不继承 cullface，避免切面在游戏里被剔除。
                cullface: '',
                tint: data.tint ?? -1,
                material_name: data.material_name,
            };
        });
        return faces;
    }

    function makeCutPieces(original, axis, fraction) {
        const from = original.from.slice();
        const to = original.to.slice();
        const low = Math.min(from[axis], to[axis]);
        const high = Math.max(from[axis], to[axis]);
        if (high - low < 1e-6) return null;
        const cut = low + (high - low) * fraction;
        if (cut <= low + 1e-6 || cut >= high - 1e-6) return null;
        const lowPiece = { from: from.slice(), to: to.slice() };
        const highPiece = { from: from.slice(), to: to.slice() };
        if (from[axis] <= to[axis]) {
            lowPiece.to[axis] = cut;
            highPiece.from[axis] = cut;
        } else {
            lowPiece.from[axis] = cut;
            highPiece.to[axis] = cut;
        }
        return { low: lowPiece, high: highPiece };
    }

    function applyPiece(cube, piece, faces, convertBoxUV) {
        cube.from = piece.from.slice();
        cube.to = piece.to.slice();
        if (convertBoxUV) {
            cube.box_uv = false;
            cube.uv_offset = [0, 0];
        }
        if (faces) {
            for (const key of FACE_KEYS) {
                const data = faces[key];
                const face = cube.faces[key];
                face.uv = data.uv.slice();
                face.rotation = data.rotation;
                face.uv_size = data.uv_size.slice();
            }
        }
        cube.autouv = 0;
        cube.preview_controller?.updateGeometry?.(cube);
        cube.preview_controller?.updateFaces?.(cube);
        cube.preview_controller?.updateUV?.(cube);
    }

    function cutSelectedCubes(input = {}) {
        if (!Project || !Modes.edit) return { ok: false, error: '请先打开工程并进入编辑模式。' };
        const cubes = collectSelectedCubes();
        if (!cubes.length) return { ok: false, error: '请先选中要切分的方块。' };
        const axis = ['x', 'y', 'z'].includes(input.axis) ? input.axis : 'x';
        const axisIndex = { x: 0, y: 1, z: 2 }[axis];
        const fraction = clamp(Number(input.fraction) || .5, .001, .999);
        const mode = ['both', 'low', 'high'].includes(input.mode) ? input.mode : 'both';
        const remapUV = input.remapUV !== false;
        const positiveFace = ['east', 'up', 'south'][axisIndex];
        const negativeFace = ['west', 'down', 'north'][axisIndex];

        Undo.initEdit({ outliner: true, elements: cubes.slice(), groups: [], selection: true });
        const newCubes = [];
        let cuts = 0;
        try {
            for (const cube of cubes) {
                const original = captureCube(cube, remapUV);
                const pieces = makeCutPieces(original, axisIndex, fraction);
                if (!pieces) continue;
                const convertBoxUV = Boolean(remapUV && original.boxUV);
                const lowFaces = remapUV ? computePieceFaces(original, pieces.low, positiveFace, true) : null;
                const highFaces = remapUV ? computePieceFaces(original, pieces.high, negativeFace, true) : null;

                if (mode === 'both') {
                    const copy = typeof cube.duplicate === 'function' ? cube.duplicate() : null;
                    if (!copy) continue;
                    applyPiece(cube, pieces.low, lowFaces, convertBoxUV);
                    applyPiece(copy, pieces.high, highFaces, convertBoxUV);
                    copy.name = `${cube.name}_b`;
                    newCubes.push(copy);
                } else if (mode === 'low') {
                    applyPiece(cube, pieces.low, lowFaces, convertBoxUV);
                } else {
                    applyPiece(cube, pieces.high, highFaces, convertBoxUV);
                }
                cuts++;
            }
            Undo.finishEdit('割补：切块', {
                outliner: true,
                elements: cubes.concat(newCubes),
                groups: [],
                selection: true,
            });
        } catch (error) {
            Undo.cancelEdit(true);
            return { ok: false, error: error?.message || String(error) };
        }
        Canvas.updateAll?.();
        return { ok: true, cuts, cubes: cubes.length + newCubes.length, newCubes: newCubes.length, axis, fraction, mode, remapUV };
    }

    // ==================== 补块 ====================
    function cubeBounds(cube) {
        const from = cube.from, to = cube.to;
        return {
            min: [Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.min(from[2], to[2])],
            max: [Math.max(from[0], to[0]), Math.max(from[1], to[1]), Math.max(from[2], to[2])],
        };
    }

    function boxesOverlap(aMin, aMax, bMin, bMax) {
        const eps = 1e-5;
        for (let axis = 0; axis < 3; axis++) {
            if (Math.max(aMin[axis], bMin[axis]) >= Math.min(aMax[axis], bMax[axis]) - eps) return false;
        }
        return true;
    }

    function unionBounds(cubes) {
        const min = [Infinity, Infinity, Infinity];
        const max = [-Infinity, -Infinity, -Infinity];
        for (const cube of cubes) {
            const bounds = cubeBounds(cube);
            for (let axis = 0; axis < 3; axis++) {
                min[axis] = Math.min(min[axis], bounds.min[axis]);
                max[axis] = Math.max(max[axis], bounds.max[axis]);
            }
        }
        return { min, max };
    }

    function buildConnectBox(cubes) {
        if (cubes.length !== 2) return { error: '“连接两个方块”需要恰好选中 2 个方块。' };
        if (!axisAligned(cubes[0]) || !axisAligned(cubes[1])) {
            return { error: '连接模式只支持没有旋转的方块（包括父级骨骼旋转为 0）。' };
        }
        const a = cubeBounds(cubes[0]);
        const b = cubeBounds(cubes[1]);
        const gaps = [];
        for (let axis = 0; axis < 3; axis++) {
            if (a.max[axis] <= b.min[axis] + 1e-5) gaps.push({ axis, from: a.max[axis], to: b.min[axis] });
            else if (b.max[axis] <= a.min[axis] + 1e-5) gaps.push({ axis, from: b.max[axis], to: a.min[axis] });
        }
        if (gaps.length === 0) return { error: '两个方块已经相接或重叠，不需要补块。' };
        if (gaps.length > 1) return { error: '两个方块在多个轴向都不相邻，无法用一个方块连接。' };
        const gap = gaps[0];
        const from = [0, 0, 0];
        const to = [0, 0, 0];
        for (let axis = 0; axis < 3; axis++) {
            if (axis === gap.axis) {
                from[axis] = gap.from;
                to[axis] = gap.to;
            } else {
                from[axis] = Math.max(a.min[axis], b.min[axis]);
                to[axis] = Math.min(a.max[axis], b.max[axis]);
                if (to[axis] - from[axis] <= 1e-5) return { error: '两个方块在连接方向上的截面没有重叠，无法补块。' };
            }
        }
        return { from, to, gapAxis: gap.axis };
    }

    function countRangeCells(bounds, cellSize) {
        const nx = Math.max(1, Math.ceil((bounds.max[0] - bounds.min[0]) / cellSize));
        const ny = Math.max(1, Math.ceil((bounds.max[1] - bounds.min[1]) / cellSize));
        const nz = Math.max(1, Math.ceil((bounds.max[2] - bounds.min[2]) / cellSize));
        return nx * ny * nz;
    }

    function buildFillSpecs(input = {}) {
        const cubes = collectSelectedCubes();
        if (!cubes.length) return { ok: false, error: '请先选中方块。' };
        const mode = input.mode === 'range' ? 'range' : 'connect';
        const cellSize = Math.max(.01, Number(input.cellSize) || 1);

        if (mode === 'connect') {
            const bridge = buildConnectBox(cubes);
            if (bridge.error) return { ok: false, error: bridge.error };
            const center = [0, 1, 2].map(axis => (bridge.from[axis] + bridge.to[axis]) / 2);
            return {
                ok: true,
                mode,
                specs: [{ from: bridge.from, to: bridge.to, origin: center, rotation: [0, 0, 0] }],
                cubes: cubes.length,
                sourceCube: cubes[0],
                parent: cubes[0].parent,
            };
        }

        const aligned = cubes.filter(axisAligned);
        if (!aligned.length) return { ok: false, error: '范围填充只支持没有旋转的方块（包括父级骨骼旋转为 0）。' };
        const bounds = unionBounds(aligned);
        const estimated = countRangeCells(bounds, cellSize);
        if (estimated > MAX_CUBES * 2) {
            return { ok: false, error: `网格数量约 ${estimated}，可能生成过多方块。请增大格子尺寸或缩小选择范围。` };
        }

        const allCubes = Cube.all.filter(cube => nodeVisible(cube));
        const allBounds = allCubes.map(cube => ({ cube, bounds: cubeBounds(cube) }));
        const specs = [];
        for (let x = bounds.min[0]; x < bounds.max[0] - 1e-6; x += cellSize) {
            for (let y = bounds.min[1]; y < bounds.max[1] - 1e-6; y += cellSize) {
                for (let z = bounds.min[2]; z < bounds.max[2] - 1e-6; z += cellSize) {
                    const from = [x, y, z];
                    const to = [
                        Math.min(x + cellSize, bounds.max[0]),
                        Math.min(y + cellSize, bounds.max[1]),
                        Math.min(z + cellSize, bounds.max[2]),
                    ];
                    let occupied = false;
                    for (const entry of allBounds) {
                        if (boxesOverlap(from, to, entry.bounds.min, entry.bounds.max)) {
                            occupied = true;
                            break;
                        }
                    }
                    if (!occupied) specs.push({ from, to });
                }
            }
        }
        if (!specs.length) return { ok: false, error: '选择范围内没有可填充的空隙。' };
        if (specs.length > MAX_CUBES) {
            return { ok: false, error: `需要生成 ${specs.length} 个方块，超过安全上限 ${MAX_CUBES}。请增大格子尺寸或缩小范围。` };
        }
        return {
            ok: true,
            mode,
            specs,
            cubes: aligned.length,
            sourceCube: aligned[0],
            parent: aligned[0].parent,
            center: [
                (bounds.min[0] + bounds.max[0]) / 2,
                (bounds.min[1] + bounds.max[1]) / 2,
                (bounds.min[2] + bounds.max[2]) / 2,
            ],
        };
    }

    function fillSelectedCubes(input = {}) {
        if (!Project || !Modes.edit) return { ok: false, error: '请先打开工程并进入编辑模式。' };
        const built = buildFillSpecs(input);
        if (!built.ok) return built;
        const textureMode = ['follow', 'auto', 'none'].includes(input.textureMode) ? input.textureMode : 'follow';
        const color = /^#[0-9a-fA-F]{6}$/.test(input.color || '') ? input.color : '#8d8d96';

        let texture = null;
        let newTexture = null;
        let faces = null;
        if (textureMode === 'auto') {
            newTexture = createSolidTexture(color);
            texture = newTexture;
            faces = makeFaceData(texture, [0, 0, 16, 16]);
        } else if (textureMode === 'follow' && built.sourceCube) {
            faces = faceTemplateFromCube(built.sourceCube);
        } else {
            faces = makeFaceData(null, [0, 0, 0, 0]);
        }

        const aspects = {
            outliner: true,
            elements: [],
            groups: [],
            selection: true,
            textures: newTexture ? [newTexture] : [],
            bitmap: Boolean(newTexture),
        };
        Undo.initEdit(aspects);
        const created = [];
        let root = null;
        try {
            if (newTexture) { newTexture.add(false); newTexture.select(); }
            if (built.mode === 'connect') {
                const spec = built.specs[0];
                const cube = new Cube({
                    name: `${built.sourceCube?.name || 'Cube'}_bridge`,
                    box_uv: false,
                    autouv: 0,
                    origin: spec.origin,
                    from: spec.from,
                    to: spec.to,
                    rotation: [0, 0, 0],
                    faces: cloneFaceData(faces),
                });
                const parent = built.parent;
                if (parent && typeof Group !== 'undefined' && parent instanceof Group) cube.addTo(parent);
                cube.init();
                created.push(cube);
            } else {
                root = new Group({ name: uniqueGroupName('Fill'), origin: built.center });
                const parent = built.parent;
                if (parent && typeof Group !== 'undefined' && parent instanceof Group) root.addTo(parent);
                root.init();
                built.specs.forEach((spec, index) => {
                    const cubeCenter = [0, 1, 2].map(axis => (spec.from[axis] + spec.to[axis]) / 2);
                    const cube = new Cube({
                        name: `${root.name}_${index + 1}`,
                        box_uv: false,
                        autouv: 0,
                        origin: cubeCenter,
                        from: spec.from,
                        to: spec.to,
                        rotation: [0, 0, 0],
                        faces: cloneFaceData(faces),
                    });
                    cube.addTo(root).init();
                    created.push(cube);
                });
            }
            aspects.elements = created;
            aspects.groups = root ? [root] : [];
            Undo.finishEdit('割补：补块', aspects);
        } catch (error) {
            Undo.cancelEdit(true);
            return { ok: false, error: error?.message || String(error) };
        }
        Canvas.updateAll?.();
        return {
            ok: true,
            mode: built.mode,
            cubes: created.length,
            group: root?.name || null,
            texture: texture?.name || null,
        };
    }

    // ==================== 点式割补 ====================
    const POINT_FACES = {
        south: { label: '南面 (+Z)', axis: 2, sign: 1, uAxis: 0, uSign: 1, vAxis: 1, vSign: 1 },
        north: { label: '北面 (-Z)', axis: 2, sign: -1, uAxis: 0, uSign: -1, vAxis: 1, vSign: 1 },
        east: { label: '东面 (+X)', axis: 0, sign: 1, uAxis: 2, uSign: -1, vAxis: 1, vSign: 1 },
        west: { label: '西面 (-X)', axis: 0, sign: -1, uAxis: 2, uSign: 1, vAxis: 1, vSign: 1 },
        up: { label: '上面 (+Y)', axis: 1, sign: 1, uAxis: 0, uSign: 1, vAxis: 2, vSign: -1 },
        down: { label: '下面 (-Y)', axis: 1, sign: -1, uAxis: 0, uSign: 1, vAxis: 2, vSign: 1 },
    };

    function pointFaceInfo(cube, faceKey) {
        const config = POINT_FACES[faceKey] || POINT_FACES.south;
        const bounds = cubeBounds(cube);
        return {
            config,
            faceKey,
            bounds,
            planeCoord: config.sign > 0 ? bounds.max[config.axis] : bounds.min[config.axis],
            uMin: bounds.min[config.uAxis],
            uMax: bounds.max[config.uAxis],
            vMin: bounds.min[config.vAxis],
            vMax: bounds.max[config.vAxis],
            width: bounds.max[config.uAxis] - bounds.min[config.uAxis],
            height: bounds.max[config.vAxis] - bounds.min[config.vAxis],
        };
    }

    function localPointToProject(info, u, v) {
        const point = [0, 0, 0];
        point[info.config.uAxis] = info.config.uSign > 0 ? info.uMin + u : info.uMax - u;
        point[info.config.vAxis] = info.config.vSign > 0 ? info.vMin + v : info.vMax - v;
        point[info.config.axis] = info.planeCoord;
        return point;
    }

    function projectPointToLocal(info, point) {
        return {
            u: info.config.uSign > 0
                ? point[info.config.uAxis] - info.uMin
                : info.uMax - point[info.config.uAxis],
            v: info.config.vSign > 0
                ? point[info.config.vAxis] - info.vMin
                : info.vMax - point[info.config.vAxis],
        };
    }

    function snapFaceLocal(value, max, step) {
        const clamped = clamp(value, 0, max);
        if (!(step > 1e-6)) return clamped;
        if (Math.abs(clamped) <= step * .35) return 0;
        if (Math.abs(clamped - max) <= step * .35) return max;
        return clamp(Math.round(clamped / step) * step, 0, max);
    }

    function polygonArea(points) {
        let area = 0;
        for (let index = 0; index < points.length; index++) {
            const a = points[index];
            const b = points[(index + 1) % points.length];
            area += a.u * b.v - b.u * a.v;
        }
        return area / 2;
    }

    function segmentsIntersect2D(a, b, c, d) {
        const orient = (p, q, r) => (q.u - p.u) * (r.v - p.v) - (q.v - p.v) * (r.u - p.u);
        const o1 = orient(a, b, c);
        const o2 = orient(a, b, d);
        const o3 = orient(c, d, a);
        const o4 = orient(c, d, b);
        const eps = 1e-7;
        return ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps))
            && ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps));
    }

    function isSimplePolygon(points) {
        const count = points.length;
        for (let i = 0; i < count; i++) {
            const a = points[i];
            const b = points[(i + 1) % count];
            for (let j = i + 1; j < count; j++) {
                if (j === i || j === (i + 1) % count || (j + 1) % count === i) continue;
                const c = points[j];
                const d = points[(j + 1) % count];
                if (segmentsIntersect2D(a, b, c, d)) return false;
            }
        }
        return true;
    }

    function polygonIntervalsAt(points, y) {
        const crossings = [];
        for (let index = 0; index < points.length; index++) {
            const a = points[index];
            const b = points[(index + 1) % points.length];
            if ((a.v <= y) === (b.v <= y)) continue;
            const t = (y - a.v) / (b.v - a.v);
            const value = a.u + (b.u - a.u) * t;
            // 采样线偏移会带来 1e-7 级误差，靠近整数的交点回正，避免 UV/坐标出现 3.9999999。
            crossings.push(Math.abs(value - Math.round(value)) < 1e-6 ? Math.round(value) : value);
        }
        crossings.sort((a, b) => a - b);
        const intervals = [];
        for (let index = 0; index + 1 < crossings.length; index += 2) {
            const low = crossings[index];
            const high = crossings[index + 1];
            if (high - low > 1e-6) intervals.push([low, high]);
        }
        return intervals;
    }

    function mergeIntervals(intervals, low, high) {
        const clipped = intervals
            .map(([a, b]) => [clamp(Math.min(a, b), low, high), clamp(Math.max(a, b), low, high)])
            .filter(([a, b]) => b - a > 1e-6)
            .sort((a, b) => a[0] - b[0]);
        const merged = [];
        for (const interval of clipped) {
            const last = merged[merged.length - 1];
            if (last && interval[0] <= last[1] + 1e-6) last[1] = Math.max(last[1], interval[1]);
            else merged.push(interval.slice());
        }
        return merged;
    }

    function complementIntervals(intervals, low, high) {
        const result = [];
        let cursor = low;
        for (const [a, b] of intervals) {
            if (a > cursor + 1e-6) result.push([cursor, a]);
            cursor = Math.max(cursor, b);
        }
        if (cursor < high - 1e-6) result.push([cursor, high]);
        return result;
    }

    // 把面内多边形按水平条带切成矩形。条带有相同区间时自动合并，矩形截面规则时不会产生无意义的一堆薄片。
    function rasterizePointPolygon(points, width, height, step, mode) {
        const rows = Math.max(1, Math.ceil(height / step - 1e-9));
        const rowHeight = height / rows;
        const runs = [];
        let current = null;
        for (let row = 0; row < rows; row++) {
            const v0 = row * rowHeight;
            const v1 = Math.min(height, (row + 1) * rowHeight);
            // 稍微偏移采样线，避开多边形顶点正好落在条带中线时的奇偶配对歧义。
            const mid = (v0 + v1) / 2 + 1e-7;
            let intervals = mergeIntervals(polygonIntervalsAt(points, mid), 0, width);
            if (mode === 'outside') intervals = complementIntervals(intervals, 0, width);
            const key = intervals.map(([a, b]) => `${a.toFixed(6)}:${b.toFixed(6)}`).join('|');
            if (current && current.key === key) {
                current.v1 = v1;
            } else {
                current = { key, intervals, v0, v1 };
                runs.push(current);
            }
        }
        const rects = [];
        for (const run of runs) {
            for (const [u0, u1] of run.intervals) {
                rects.push({ u0, u1, v0: run.v0, v1: run.v1 });
            }
        }
        return rects;
    }

    function pointSpecFromRect(rect, info, cube, normalRange) {
        const a = localPointToProject(info, rect.u0, rect.v0);
        const b = localPointToProject(info, rect.u1, rect.v1);
        const from = [0, 0, 0];
        const to = [0, 0, 0];
        for (let axis = 0; axis < 3; axis++) {
            from[axis] = Math.min(a[axis], b[axis]);
            to[axis] = Math.max(a[axis], b[axis]);
        }
        const low = Math.min(normalRange[0], normalRange[1]);
        const high = Math.max(normalRange[0], normalRange[1]);
        from[info.config.axis] = low;
        to[info.config.axis] = high;
        return {
            from,
            to,
            center: [0, 1, 2].map(axis => (from[axis] + to[axis]) / 2),
            origin: cube.origin.slice(),
            rotation: cube.rotation.slice(),
            u0: rect.u0,
            u1: rect.u1,
            v0: rect.v0,
            v1: rect.v1,
        };
    }

    function buildPointCutSpecs(input = {}) {
        const cubes = input.cube ? [input.cube] : collectSelectedCubes();
        if (!cubes.length) return { ok: false, error: '请先选中 1 个方块。' };
        if (cubes.length > 1) return { ok: false, error: '点式割补一次只处理 1 个方块，请只选中一个。' };
        const cube = cubes[0];
        if (!axisAligned(cube)) {
            return { ok: false, error: '点式割补只支持没有旋转的方块（包括父级骨骼旋转为 0）。' };
        }
        const faceKey = POINT_FACES[input.face] ? input.face : 'south';
        const info = pointFaceInfo(cube, faceKey);
        if (!(info.width > 1e-6) || !(info.height > 1e-6)) {
            return { ok: false, error: '方块在所选面上的尺寸为 0。' };
        }
        const operation = ['outside', 'inside', 'both', 'add'].includes(input.operation) ? input.operation : 'outside';
        const step = clamp(Number(input.step) || 1, .25, 16);
        const snap = Math.max(0, Number(input.snap) || 0);
        const snapValue = (value, max) => snap > 1e-6
            ? snapFaceLocal(value, max, snap)
            : clamp(value, 0, max);
        const points = [];
        for (const entry of Array.isArray(input.points) ? input.points : []) {
            const u = Array.isArray(entry) ? Number(entry[0]) : Number(entry?.u);
            const v = Array.isArray(entry) ? Number(entry[1]) : Number(entry?.v);
            if (Number.isFinite(u) && Number.isFinite(v)) {
                points.push({ u: snapValue(u, info.width), v: snapValue(v, info.height) });
            }
        }
        const cleaned = [];
        for (const point of points) {
            const last = cleaned[cleaned.length - 1];
            if (!last || Math.hypot(point.u - last.u, point.v - last.v) > 1e-5) cleaned.push(point);
        }
        if (cleaned.length > 1) {
            const first = cleaned[0];
            const last = cleaned[cleaned.length - 1];
            if (Math.hypot(first.u - last.u, first.v - last.v) <= 1e-5) cleaned.pop();
        }
        if (cleaned.length < 3) return { ok: false, error: '至少需要 3 个点才能围成三角形/多边形。' };
        if (cleaned.length > 64) return { ok: false, error: '点数不能超过 64 个。' };
        if (!isSimplePolygon(cleaned)) return { ok: false, error: '轮廓边发生了自相交，请撤销并重新点选。' };
        if (Math.abs(polygonArea(cleaned)) < 1e-4) return { ok: false, error: '轮廓面积太小，请重新点选。' };

        const insideRects = rasterizePointPolygon(cleaned, info.width, info.height, step, 'inside');
        const outsideRects = rasterizePointPolygon(cleaned, info.width, info.height, step, 'outside');
        const normalRange = [info.bounds.min[info.config.axis], info.bounds.max[info.config.axis]];
        const insideSpecs = insideRects.map(rect => pointSpecFromRect(rect, info, cube, normalRange));
        const outsideSpecs = outsideRects.map(rect => pointSpecFromRect(rect, info, cube, normalRange));

        let specs;
        let addSpecs = [];
        if (operation === 'inside') {
            specs = insideSpecs;
        } else if (operation === 'outside') {
            specs = outsideSpecs;
        } else if (operation === 'both') {
            specs = outsideSpecs.concat(insideSpecs);
        } else {
            const thickness = clamp(Number(input.thickness) || 2, .25, 64);
            const outward = info.config.sign > 0
                ? [info.planeCoord, info.planeCoord + thickness]
                : [info.planeCoord - thickness, info.planeCoord];
            addSpecs = insideRects.map(rect => pointSpecFromRect(rect, info, cube, outward));
            if (input.skipOccupied !== false) {
                const allCubes = (typeof Cube !== 'undefined' && Array.isArray(Cube.all) ? Cube.all : []).filter(nodeVisible);
                const occupied = allCubes.map(entry => cubeBounds(entry));
                addSpecs = addSpecs.filter(spec =>
                    !occupied.some(bounds => boxesOverlap(spec.from, spec.to, bounds.min, bounds.max))
                );
            }
            if (!addSpecs.length) {
                return { ok: false, error: '轮廓内没有可补的空位（向外体积已被占用）。' };
            }
            specs = addSpecs;
        }

        if (!specs.length) {
            return {
                ok: false,
                error: operation === 'outside'
                    ? '轮廓覆盖了整个面，没有可保留的外部区域。'
                    : '轮廓内没有可生成的方块。',
            };
        }
        if (specs.length > MAX_CUBES) {
            return { ok: false, error: `将生成 ${specs.length} 个方块，超过安全上限 ${MAX_CUBES}。请增大步长或减少点数。` };
        }
        return {
            ok: true,
            operation,
            face: faceKey,
            faceLabel: info.config.label,
            cube,
            width: info.width,
            height: info.height,
            points: cleaned,
            insideSpecs,
            outsideSpecs,
            addSpecs,
            specs,
            insideCount: insideSpecs.length,
            outsideCount: outsideSpecs.length,
            step,
        };
    }

    function computeBoxFaces(original, from, to) {
        const faces = {};
        FACE_KEYS.forEach((key, index) => {
            const data = original.faces[index];
            const faceObject = original.faceObjects?.[index];
            const remapped = faceObject
                ? remapFaceUV(faceObject, original.from, original.to, from, to)
                : null;
            const uv = remapped || data.uv.slice();
            faces[key] = {
                uv,
                rotation: data.rotation,
                texture: data.texture,
                uv_size: [uv[2] - uv[0], uv[3] - uv[1]],
                enabled: data.enabled !== false,
                // 切块内部面不继承 cullface，避免切面在游戏里被剔除。
                cullface: '',
                tint: data.tint ?? -1,
                material_name: data.material_name,
            };
        });
        return faces;
    }

    function inheritedCubeStyle(cube) {
        return {
            inflate: Number(cube.inflate) || 0,
            shade: cube.shade !== false,
            visibility: cube.visibility !== false,
            export: cube.export !== false,
            mirror_uv: Boolean(cube.mirror_uv),
        };
    }

    function applyBoxPieces(cube, specs, remapUV, actionName = '点式割补：切块') {
        if (!specs?.length) return { ok: false, error: '没有可生成的切块。' };
        const parent = cube.parent;
        const newCubes = [];
        Undo.initEdit({ outliner: true, elements: [cube], groups: [], selection: true });
        try {
            const original = captureCube(cube, remapUV);
            const convertBoxUV = Boolean(remapUV && original.boxUV);
            // 必须在改写原方块之前算完所有块的 UV，否则第一块写回后会污染后续块的 remap 基准。
            const pieceFaces = specs.map(spec => remapUV
                ? computeBoxFaces(original, spec.from, spec.to)
                : computePieceFaces(original, spec, null, false));
            specs.forEach((spec, index) => {
                const faces = pieceFaces[index];
                if (index === 0) {
                    applyPiece(cube, spec, faces, convertBoxUV);
                } else {
                    const piece = new Cube({
                        name: `${cube.name}_p${index + 1}`,
                        box_uv: false,
                        autouv: 0,
                        uv_offset: [0, 0],
                        origin: original.origin.slice(),
                        from: spec.from.slice(),
                        to: spec.to.slice(),
                        rotation: cube.rotation.slice(),
                        ...inheritedCubeStyle(cube),
                        faces: cloneFaceData(faces),
                    });
                    addCubeToParent(piece, parent);
                    piece.selected = Boolean(cube.selected);
                    newCubes.push(piece);
                }
            });
            Undo.finishEdit(actionName, {
                outliner: true,
                elements: [cube].concat(newCubes),
                groups: [],
                selection: true,
            });
        } catch (error) {
            Undo.cancelEdit(true);
            return { ok: false, error: error?.message || String(error) };
        }
        Canvas.updateAll?.();
        return { ok: true, cubes: specs.length, newCubes: newCubes.length };
    }

    function pointCutSelectedCubes(input = {}) {
        if (!Project || !Modes.edit) return { ok: false, error: '请先打开工程并进入编辑模式。' };
        const built = buildPointCutSpecs(input);
        if (!built.ok) return built;
        const cube = built.cube;
        const parent = cube.parent;
        const remapUV = input.remapUV !== false;
        const operation = built.operation;

        if (operation === 'add') {
            const created = [];
            Undo.initEdit({ outliner: true, elements: [], groups: [], selection: true });
            try {
                const template = faceTemplateFromCube(cube);
                built.specs.forEach((spec, index) => {
                    const piece = new Cube({
                        name: `${cube.name}_fill${index + 1}`,
                        box_uv: false,
                        autouv: 0,
                        origin: spec.center.slice(),
                        from: spec.from.slice(),
                        to: spec.to.slice(),
                        rotation: [0, 0, 0],
                        ...inheritedCubeStyle(cube),
                        faces: cloneFaceData(template),
                    });
                    addCubeToParent(piece, parent);
                    piece.selected = Boolean(cube.selected);
                    created.push(piece);
                });
                Undo.finishEdit('点式割补：补块', {
                    outliner: true,
                    elements: created,
                    groups: [],
                    selection: true,
                });
            } catch (error) {
                Undo.cancelEdit(true);
                return { ok: false, error: error?.message || String(error) };
            }
            Canvas.updateAll?.();
            return { ok: true, operation, cubes: created.length, newCubes: created.length, face: built.face, points: built.points.length };
        }

        const applied = applyBoxPieces(cube, built.specs, remapUV, '点式割补：切块');
        if (!applied.ok) return applied;
        return {
            ...applied,
            operation,
            face: built.face,
            points: built.points.length,
        };
    }

    // ==================== 三点切面 ====================
    function normalizePoint3(value) {
        if (Array.isArray(value)) {
            const point = value.slice(0, 3).map(Number);
            return point.length === 3 && point.every(Number.isFinite) ? point : null;
        }
        if (value && typeof value === 'object') {
            const point = [Number(value.x), Number(value.y), Number(value.z)];
            return point.every(Number.isFinite) ? point : null;
        }
        return null;
    }

    function cross3(a, b) {
        return [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
        ];
    }

    function dot3(a, b) {
        return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    }

    function distance3(a, b) {
        return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    }

    function planeCubeIntersection(cube, normal, distance) {
        const bounds = cubeBounds(cube);
        const corners = [];
        for (let index = 0; index < 8; index++) {
            corners.push([
                index & 1 ? bounds.max[0] : bounds.min[0],
                index & 2 ? bounds.max[1] : bounds.min[1],
                index & 4 ? bounds.max[2] : bounds.min[2],
            ]);
        }
        const signs = corners.map(corner => dot3(normal, corner) - distance);
        const points = [];
        const push = point => {
            if (!points.some(existing => distance3(existing, point) < 1e-5)) points.push(point);
        };
        for (let index = 0; index < 8; index++) {
            for (let bit = 0; bit < 3; bit++) {
                if (index & (1 << bit)) continue;
                const other = index | (1 << bit);
                const a = corners[index];
                const b = corners[other];
                const sa = signs[index];
                const sb = signs[other];
                if (Math.abs(sa) < 1e-7) push(a);
                if (Math.abs(sb) < 1e-7) push(b);
                if (sa * sb < -1e-12) {
                    const t = sa / (sa - sb);
                    push([
                        a[0] + (b[0] - a[0]) * t,
                        a[1] + (b[1] - a[1]) * t,
                        a[2] + (b[2] - a[2]) * t,
                    ]);
                }
            }
        }
        if (points.length < 3) return [];
        const center = [0, 0, 0];
        for (const point of points) {
            center[0] += point[0];
            center[1] += point[1];
            center[2] += point[2];
        }
        center[0] /= points.length;
        center[1] /= points.length;
        center[2] /= points.length;
        let helperAxis = 0;
        for (let axis = 1; axis < 3; axis++) {
            if (Math.abs(normal[axis]) < Math.abs(normal[helperAxis])) helperAxis = axis;
        }
        const helper = [0, 0, 0];
        helper[helperAxis] = 1;
        let e1 = cross3(normal, helper);
        let length = Math.hypot(e1[0], e1[1], e1[2]);
        if (length < 1e-6) {
            helperAxis = (helperAxis + 1) % 3;
            const fallback = [0, 0, 0];
            fallback[helperAxis] = 1;
            e1 = cross3(normal, fallback);
            length = Math.hypot(e1[0], e1[1], e1[2]);
        }
        if (length < 1e-6) return points;
        e1 = e1.map(value => value / length);
        const e2 = cross3(normal, e1);
        points.sort((a, b) => {
            const av = [a[0] - center[0], a[1] - center[1], a[2] - center[2]];
            const bv = [b[0] - center[0], b[1] - center[1], b[2] - center[2]];
            return Math.atan2(dot3(av, e2), dot3(av, e1)) - Math.atan2(dot3(bv, e2), dot3(bv, e1));
        });
        return points;
    }

    function planeBoxSpec(cube, u0, u1, v0, v1, w0, w1, uAxis, vAxis, wAxis) {
        const from = [0, 0, 0];
        const to = [0, 0, 0];
        from[uAxis] = Math.min(u0, u1);
        to[uAxis] = Math.max(u0, u1);
        from[vAxis] = Math.min(v0, v1);
        to[vAxis] = Math.max(v0, v1);
        from[wAxis] = Math.min(w0, w1);
        to[wAxis] = Math.max(w0, w1);
        return {
            from,
            to,
            center: [0, 1, 2].map(axis => (from[axis] + to[axis]) / 2),
            origin: cube.origin.slice(),
            rotation: cube.rotation.slice(),
        };
    }

    function buildPlaneCutSpecs(input = {}) {
        const cubes = input.cube ? [input.cube] : collectSelectedCubes();
        if (!cubes.length) return { ok: false, error: '请先选中 1 个方块。' };
        if (cubes.length > 1) return { ok: false, error: '三点切面一次只处理 1 个方块，请只选中一个。' };
        const cube = cubes[0];
        if (!axisAligned(cube)) {
            return { ok: false, error: '三点切面只支持没有旋转的方块（包括父级骨骼旋转为 0）。' };
        }
        const points = [];
        for (const entry of Array.isArray(input.points) ? input.points : []) {
            const point = normalizePoint3(entry);
            if (point) points.push(point);
        }
        if (points.length !== 2 && points.length !== 3) {
            return { ok: false, error: '需要 2 个点 + 当前视角，或 3 个点来确定切面。' };
        }
        const edge1 = [points[1][0] - points[0][0], points[1][1] - points[0][1], points[1][2] - points[0][2]];
        let rawNormal;
        if (points.length === 3) {
            const edge2 = [points[2][0] - points[0][0], points[2][1] - points[0][1], points[2][2] - points[0][2]];
            rawNormal = cross3(edge1, edge2);
        } else {
            const view = normalizePoint3(input.viewDirection);
            if (!view) return { ok: false, error: '两点切面需要当前视角方向；请再点第 3 个点。' };
            const viewLength = Math.hypot(view[0], view[1], view[2]);
            if (viewLength < 1e-6) return { ok: false, error: '当前视角方向无效，请再点第 3 个点。' };
            rawNormal = cross3(edge1, view.map(value => value / viewLength));
        }
        const rawLength = Math.hypot(rawNormal[0], rawNormal[1], rawNormal[2]);
        if (rawLength < 1e-6) return { ok: false, error: '两点连线与视角平行，请再点第 3 个点。' };
        let normal = rawNormal.map(value => value / rawLength);
        let axis = 0;
        for (let index = 1; index < 3; index++) {
            if (Math.abs(normal[index]) > Math.abs(normal[axis])) axis = index;
        }
        if (normal[axis] < 0) normal = normal.map(value => -value);
        const distance = dot3(normal, points[0]);
        const bounds = cubeBounds(cube);
        const uAxis = (axis + 1) % 3;
        const vAxis = (axis + 2) % 3;
        const widthU = bounds.max[uAxis] - bounds.min[uAxis];
        const widthV = bounds.max[vAxis] - bounds.min[vAxis];
        const minW = bounds.min[axis];
        const maxW = bounds.max[axis];
        if (!(widthU > 1e-6) || !(widthV > 1e-6) || !(maxW - minW > 1e-6)) {
            return { ok: false, error: '方块尺寸为 0，无法切面。' };
        }

        const cornerSigns = [];
        for (let index = 0; index < 8; index++) {
            const corner = [
                index & 1 ? bounds.max[0] : bounds.min[0],
                index & 2 ? bounds.max[1] : bounds.min[1],
                index & 4 ? bounds.max[2] : bounds.min[2],
            ];
            cornerSigns.push(dot3(normal, corner) - distance);
        }
        if (cornerSigns.every(value => value > 1e-6) || cornerSigns.every(value => value < -1e-6)) {
            return { ok: false, error: '切面没有穿过方块，请移动点位。' };
        }

        const step = clamp(Number(input.step) || 1, .25, 16);
        const nu = Math.max(1, Math.ceil(widthU / step - 1e-9));
        const nv = Math.max(1, Math.ceil(widthV / step - 1e-9));
        if (nu * nv > 250000) {
            return { ok: false, error: `切面网格 ${nu}×${nv} 过大，请增大步长。` };
        }
        const sloped = Math.abs(normal[uAxis]) > 1e-6 || Math.abs(normal[vAxis]) > 1e-6;
        if (sloped && nu * nv > MAX_CUBES) {
            return { ok: false, error: `斜切面网格 ${nu}×${nv} 过多，请增大步长。` };
        }
        const du = widthU / nu;
        const dv = widthV / nv;
        const rowRuns = [];
        for (let iv = 0; iv < nv; iv++) {
            const v0 = bounds.min[vAxis] + iv * dv;
            const v1 = iv === nv - 1 ? bounds.max[vAxis] : v0 + dv;
            const vc = (v0 + v1) / 2;
            const runs = [];
            let current = null;
            for (let iu = 0; iu < nu; iu++) {
                const u0 = bounds.min[uAxis] + iu * du;
                const u1 = iu === nu - 1 ? bounds.max[uAxis] : u0 + du;
                const uc = (u0 + u1) / 2;
                let w = (distance - normal[uAxis] * uc - normal[vAxis] * vc) / normal[axis];
                w = clamp(w, minW, maxW);
                const cleanW = Math.abs(w - Math.round(w)) < 1e-6 ? Math.round(w) : w;
                if (current && Math.abs(cleanW - current.w) < 1e-6) {
                    current.u1 = u1;
                } else {
                    if (current) runs.push(current);
                    current = { w: cleanW, u0, u1, v0, v1 };
                }
            }
            if (current) runs.push(current);
            rowRuns.push(runs);
        }
        // 同一 (w, u0, u1) 在连续多行出现时纵向合并，避免斜切面产生不必要的薄片。
        const merged = [];
        let previousActive = new Map();
        for (const runs of rowRuns) {
            const currentActive = new Map();
            for (const run of runs) {
                const key = `${run.w.toFixed(6)}|${run.u0.toFixed(6)}|${run.u1.toFixed(6)}`;
                const last = previousActive.get(key);
                if (last && Math.abs(last.v1 - run.v0) < 1e-6) {
                    last.v1 = run.v1;
                    currentActive.set(key, last);
                } else {
                    const rect = { ...run };
                    merged.push(rect);
                    currentActive.set(key, rect);
                }
            }
            previousActive = currentActive;
        }
        const lowSpecs = [];
        const highSpecs = [];
        for (const run of merged) {
            if (run.w > minW + 1e-6) {
                lowSpecs.push(planeBoxSpec(cube, run.u0, run.u1, run.v0, run.v1, minW, run.w, uAxis, vAxis, axis));
            }
            if (run.w < maxW - 1e-6) {
                highSpecs.push(planeBoxSpec(cube, run.u0, run.u1, run.v0, run.v1, run.w, maxW, uAxis, vAxis, axis));
            }
        }
        if (!lowSpecs.length || !highSpecs.length) {
            return { ok: false, error: '切面只擦到方块边界，没有形成两块体积；请调整点位或减小步长。' };
        }
        const operation = ['low', 'high', 'both'].includes(input.operation) ? input.operation : 'both';
        const specs = operation === 'low'
            ? lowSpecs
            : operation === 'high'
                ? highSpecs
                : lowSpecs.concat(highSpecs);
        if (specs.length > MAX_CUBES) {
            return { ok: false, error: `将生成 ${specs.length} 个方块，超过安全上限 ${MAX_CUBES}。请增大步长。` };
        }
        return {
            ok: true,
            operation,
            cube,
            points,
            normal,
            distance,
            axis,
            axisLabel: ['X', 'Y', 'Z'][axis],
            lowSpecs,
            highSpecs,
            specs,
            lowCount: lowSpecs.length,
            highCount: highSpecs.length,
            step,
            planePolygon: planeCubeIntersection(cube, normal, distance),
        };
    }

    function planeCutSelectedCubes(input = {}) {
        if (!Project || !Modes.edit) return { ok: false, error: '请先打开工程并进入编辑模式。' };
        const built = buildPlaneCutSpecs(input);
        if (!built.ok) return built;
        const applied = applyBoxPieces(built.cube, built.specs, input.remapUV !== false, '点式割补：三点切面');
        if (!applied.ok) return applied;
        return {
            ...applied,
            operation: built.operation,
            axis: built.axis,
            points: built.points.length,
        };
    }

    // ==================== 对话框样式 ====================
    const DIALOG_STYLE = `
        <style>
            .pcf-root { color: var(--color-text, #ddd); font-size: 12px; }
            .pcf-root * { box-sizing: border-box; }
            .pcf-panel { background: var(--color-button, #333); border: 1px solid var(--color-border, #555); border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; }
            .pcf-panel h4 { margin: 0 0 6px; font-size: 12px; font-weight: 600; opacity: .85; }
            .pcf-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 12px; }
            .pcf-row { display: grid; grid-template-columns: 78px minmax(0, 1fr); align-items: center; gap: 6px; margin: 3px 0; }
            .pcf-row.wide { grid-column: 1 / -1; }
            .pcf-row output { font-family: monospace; min-width: 34px; text-align: right; }
            .pcf-input, .pcf-select { background: var(--color-background, #222); color: var(--color-text, #ddd); border: 1px solid var(--color-border, #555); border-radius: 4px; padding: 3px 5px; min-width: 0; }
            .pcf-range { width: 100%; }
            .pcf-preview { display: flex; justify-content: center; align-items: center; background: var(--color-background, #222); border: 1px solid var(--color-border, #555); border-radius: 6px; padding: 6px; }
            .pcf-preview canvas { max-width: 100%; max-height: 240px; image-rendering: pixelated; }
            .pcf-hint { opacity: .65; font-size: 11px; line-height: 1.4; }
            .pcf-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
            .pcf-actions .btn { font-size: 11px; padding: 3px 9px; }
            .pcf-inline { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
        </style>`;

    function readNumber(id, fallback) {
        const element = document.getElementById(id);
        const value = Number(element?.value);
        return Number.isFinite(value) ? value : fallback;
    }
    function readValue(id, fallback = '') {
        return document.getElementById(id)?.value ?? fallback;
    }
    function readChecked(id) {
        return Boolean(document.getElementById(id)?.checked);
    }

    function readGeneratorOptions() {
        return {
            shape: readValue('pcf_shape', 'polygon'),
            output: readValue('pcf_output', 'solid'),
            count: readNumber('pcf_count', 8),
            radius: readNumber('pcf_radius', 6),
            innerRadius: readNumber('pcf_inner', 0),
            rotation: readNumber('pcf_rotation', 0),
            cellSize: readNumber('pcf_cell', 1),
            thickness: readNumber('pcf_thickness', 2),
            barWidth: readNumber('pcf_bar', 1),
            overlap: readNumber('pcf_overlap', .6),
            plane: readValue('pcf_plane', 'xy'),
            center: [readNumber('pcf_cx', 0), readNumber('pcf_cy', 16), readNumber('pcf_cz', 0)],
            textureMode: readValue('pcf_texture', 'auto'),
            color: readValue('pcf_color', '#8d8d96'),
            uvRect: [readNumber('pcf_u1', 0), readNumber('pcf_v1', 0), readNumber('pcf_u2', 4), readNumber('pcf_v2', 4)],
            groupName: readValue('pcf_group', 'Polygon'),
        };
    }

    function readCutOptions() {
        return {
            axis: readValue('pcf_cut_axis', 'x'),
            fraction: readNumber('pcf_cut_fraction', 50) / 100,
            mode: readValue('pcf_cut_mode', 'both'),
            remapUV: readChecked('pcf_cut_remap'),
            wireframe: readChecked('pcf_cut_preview_wire'),
        };
    }

    function readFillOptions() {
        return {
            mode: readValue('pcf_fill_mode', 'connect'),
            cellSize: readNumber('pcf_fill_cell', 1),
            textureMode: readValue('pcf_fill_texture', 'follow'),
            color: readValue('pcf_fill_color', '#8d8d96'),
        };
    }

    function buildCutPreviewSpecs(options) {
        const cubes = collectSelectedCubes();
        const low = [];
        const high = [];
        const makeSpec = (cube, original, piece) => {
            const center = [0, 1, 2].map(axis => (piece.from[axis] + piece.to[axis]) / 2);
            const size = [0, 1, 2].map(axis => Math.abs(piece.to[axis] - piece.from[axis]));
            let matrix = null;
            if (cube.mesh?.matrixWorld && typeof THREE !== 'undefined') {
                cube.mesh.updateWorldMatrix?.(true, false);
                matrix = sceneLocalMatrix(cube.mesh.matrixWorld.clone());
            }
            return { from: piece.from, to: piece.to, origin: original.origin, rotation: cube.rotation, center, size, matrix };
        };
        for (const cube of cubes) {
            const original = captureCube(cube, false);
            const pieces = makeCutPieces(original, { x: 0, y: 1, z: 2 }[options.axis], clamp(Number(options.fraction) || .5, .001, .999));
            if (!pieces) continue;
            if (options.mode === 'both' || options.mode === 'low') {
                low.push(makeSpec(cube, original, pieces.low));
            }
            if (options.mode === 'both' || options.mode === 'high') {
                high.push(makeSpec(cube, original, pieces.high));
            }
        }
        return { low, high };
    }

    function updateGeneratePreview() {
        if (!readChecked('pcf_preview_live') || !previewSupported()) {
            clearViewPreview();
            return;
        }
        const options = normalizeGenerateOptions(readGeneratorOptions());
        const part = buildPolygonParts(options);
        if (part.error || !part.specs?.length) {
            clearViewPreview();
            return;
        }
        const parent = currentGroup();
        const specs = part.specs.map(spec => ({
            ...spec,
            matrix: previewMatrixForCube(spec.center, spec.rotation, parent),
        }));
        showViewPreview([{ specs, color: 0x52d9ff, opacity: .35 }]);
    }

    function updateCutPreview() {
        if (!readChecked('pcf_cut_preview_live') || !previewSupported()) {
            clearViewPreview();
            return;
        }
        const options = readCutOptions();
        const pieces = buildCutPreviewSpecs(options);
        if (!pieces.low.length && !pieces.high.length) {
            clearViewPreview();
            return;
        }
        showViewPreview([
            { specs: pieces.low, color: 0x52d9ff, opacity: options.wireframe ? .92 : .4, wireframe: options.wireframe },
            { specs: pieces.high, color: 0xffa94d, opacity: options.wireframe ? .92 : .4, wireframe: options.wireframe },
        ]);
    }

    function updateFillPreview() {
        if (!readChecked('pcf_fill_preview_live') || !previewSupported()) {
            clearViewPreview();
            return;
        }
        const options = readFillOptions();
        const built = buildFillSpecs({ mode: options.mode, cellSize: options.cellSize });
        if (!built.ok || !built.specs?.length) {
            clearViewPreview();
            return;
        }
        const specs = built.specs.map(spec => {
            const center = [0, 1, 2].map(axis => (spec.from[axis] + spec.to[axis]) / 2);
            return {
                ...spec,
                center,
                matrix: previewMatrixForCube(center, [0, 0, 0], built.parent),
            };
        });
        showViewPreview([{ specs, color: 0x65d98b, opacity: .35 }]);
    }

    // ==================== 生成器对话框 ====================
    function previewPolygon() {
        const canvas = document.getElementById('pcf_preview');
        if (!canvas) return;
        const options = normalizeGenerateOptions(readGeneratorOptions());
        const part = buildPolygonParts(options);
        const ctx = canvas.getContext('2d');
        const width = canvas.width = 260;
        const height = canvas.height = 260;
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = 'rgba(255,255,255,.04)';
        ctx.fillRect(0, 0, width, height);

        const scale = Math.min(width, height) * .40 / Math.max(1, options.radius + (options.output === 'edges' ? options.barWidth : options.cellSize));
        const offsetX = width / 2;
        const offsetY = height / 2;
        const project = ([x, y]) => [offsetX + x * scale, offsetY + y * scale];
        const preset = options.shape === 'octagon' || options.shape === 'hexadecagon';

        // grid
        if (options.output !== 'edges' && !preset) {
            ctx.strokeStyle = 'rgba(255,255,255,.06)';
            ctx.lineWidth = 1;
            const step = options.cellSize * scale;
            for (let x = offsetX % step; x < width; x += step) {
                ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
            }
            for (let y = offsetY % step; y < height; y += step) {
                ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
            }
        }

        if (part.specs) {
            if (options.output === 'edges' || (preset && options.output !== 'solid')) {
                ctx.strokeStyle = options.color;
                ctx.lineWidth = Math.max(2, options.barWidth * scale);
                ctx.lineCap = 'round';
                const outer = polygonVertices(options);
                const inner = preset ? null : buildInnerVertices(outer, options.innerRadius, options.radius);
                const drawEdges = vertices => {
                    for (const [a, b] of polygonEdges(vertices)) {
                        const pa = project(a), pb = project(b);
                        ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
                    }
                };
                drawEdges(outer);
                if (inner) drawEdges(inner);
            } else if (preset && options.output === 'solid') {
                const boxes = buildOverlappingBoxes(options);
                for (const box of boxes) {
                    const angle = degToRad(box.angle);
                    const cos = Math.cos(angle), sin = Math.sin(angle);
                    const corners = [
                        [-box.width / 2, -box.height / 2],
                        [box.width / 2, -box.height / 2],
                        [box.width / 2, box.height / 2],
                        [-box.width / 2, box.height / 2],
                    ].map(([x, y]) => project([x * cos - y * sin, x * sin + y * cos]));
                    ctx.beginPath();
                    corners.forEach(([x, y], index) => {
                        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
                    });
                    ctx.closePath();
                    ctx.fillStyle = 'rgba(82,217,255,.14)';
                    ctx.fill();
                    ctx.strokeStyle = 'rgba(82,217,255,.75)';
                    ctx.lineWidth = 1;
                    ctx.stroke();
                }
                ctx.strokeStyle = 'rgba(255,255,255,.7)';
                ctx.beginPath();
                polygonVertices(options).forEach(([x, y], index) => {
                    const [px, py] = project([x, y]);
                    if (index === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
                });
                ctx.closePath();
                ctx.stroke();
            } else {
                const cellSizePx = Math.max(2, options.cellSize * scale);
                ctx.fillStyle = options.color;
                const cells = part.cells || [];
                if (cells.length <= 4000) {
                    for (const cell of cells) {
                        const [x, y] = project([cell.x, cell.y]);
                        ctx.fillRect(x - cellSizePx / 2, y - cellSizePx / 2, cellSizePx, cellSizePx);
                    }
                } else {
                    ctx.fillStyle = 'rgba(255,200,80,.9)';
                    ctx.font = '11px sans-serif';
                    ctx.fillText('格子过多，预览仅显示轮廓', 8, 18);
                }
                const outer = polygonVertices(options);
                const inner = buildInnerVertices(outer, options.innerRadius, options.radius);
                ctx.strokeStyle = 'rgba(255,255,255,.7)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                outer.forEach(([x, y], index) => {
                    const [px, py] = project([x, y]);
                    if (index === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
                });
                ctx.closePath();
                ctx.stroke();
                if (inner) {
                    ctx.beginPath();
                    inner.forEach(([x, y], index) => {
                        const [px, py] = project([x, y]);
                        if (index === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
                    });
                    ctx.closePath();
                    ctx.stroke();
                }
            }
        } else {
            ctx.fillStyle = '#d9534f';
            ctx.font = '12px sans-serif';
            ctx.fillText(part.error || '无预览', 10, 20);
        }
    }

    function updateGeneratorVisibility() {
        const shape = readValue('pcf_shape', 'polygon');
        const output = readValue('pcf_output', 'solid');
        const textureMode = readValue('pcf_texture', 'auto');
        const preset = shape === 'octagon' || shape === 'hexadecagon';
        const show = (id, visible) => {
            const element = document.getElementById(id);
            if (element) element.style.display = visible ? '' : 'none';
        };
        show('pcf_count_row', !preset);
        show('pcf_inner_row', !preset && (output === 'ring' || output === 'outline' || output === 'edges'));
        show('pcf_cell_row', !preset && output !== 'edges');
        show('pcf_bar_row', preset ? output !== 'solid' : output === 'edges');
        show('pcf_overlap_row', preset ? output !== 'solid' : output === 'edges');
        show('pcf_color_row', textureMode === 'auto');
        show('pcf_uv_row', textureMode === 'current');
        const countLabel = document.querySelector('#pcf_count_row label');
        if (countLabel) countLabel.textContent = shape === 'star' ? '角数' : '边数';
        const barLabel = document.querySelector('#pcf_bar_row label');
        if (barLabel) barLabel.textContent = preset ? '边框宽度' : '边条宽度';
        scheduleViewPreview(updateGeneratePreview);
        try {
            previewPolygon();
        } catch (error) {
            console.warn('[polygon_cut_fill] 2D preview failed', error);
        }
    }

    function openGenerateDialog() {
        if (!Project || !Modes.edit) {
            Blockbench.showQuickMessage('请先打开工程并进入编辑模式。', 2400);
            return;
        }
        closeActiveToolDialog();
        const dialog = new Dialog({
            id: 'polygon_cut_fill_generate_dialog',
            title: '生成多边形（方块）',
            width: 760,
            height: 700,
            lines: [`${DIALOG_STYLE}
                <div class="pcf-root" id="pcf_root">
                    <div class="pcf-panel">
                        <div class="pcf-grid">
                            <div class="pcf-row"><label>形状</label>
                                <select id="pcf_shape" class="pcf-select">
                                    <option value="polygon">正多边形</option>
                                    <option value="star">星形</option>
                                    <option value="octagon">八边形（Shape Generator）</option>
                                    <option value="hexadecagon">十六边形（Shape Generator）</option>
                                </select>
                            </div>
                            <div class="pcf-row"><label>输出</label>
                                <select id="pcf_output" class="pcf-select">
                                    <option value="solid">实心</option>
                                    <option value="ring">空心 / 边框</option>
                                    <option value="outline">轮廓</option>
                                    <option value="edges">旋转边条</option>
                                </select>
                            </div>
                            <div class="pcf-row" id="pcf_count_row"><label>边数</label>
                                <div class="pcf-inline"><input id="pcf_count" class="pcf-input" type="number" min="3" max="128" step="1" value="8" style="width:80px"><span class="pcf-hint">3–128</span></div>
                            </div>
                            <div class="pcf-row"><label>半径</label>
                                <input id="pcf_radius" class="pcf-input" type="number" min="0.25" max="64" step="0.25" value="6">
                            </div>
                            <div class="pcf-row" id="pcf_inner_row"><label>内半径</label>
                                <input id="pcf_inner" class="pcf-input" type="number" min="0" max="64" step="0.25" value="3">
                            </div>
                            <div class="pcf-row"><label>旋转角度</label>
                                <input id="pcf_rotation" class="pcf-input" type="number" min="-360" max="360" step="1" value="0">
                            </div>
                            <div class="pcf-row" id="pcf_cell_row"><label>格子尺寸</label>
                                <input id="pcf_cell" class="pcf-input" type="number" min="0.25" max="8" step="0.25" value="1">
                            </div>
                            <div class="pcf-row" id="pcf_bar_row"><label>边条宽度</label>
                                <input id="pcf_bar" class="pcf-input" type="number" min="0.25" max="8" step="0.25" value="1">
                            </div>
                            <div class="pcf-row" id="pcf_overlap_row"><label>边条搭接</label>
                                <input id="pcf_overlap" class="pcf-input" type="number" min="0" max="2" step="0.1" value="0.6">
                            </div>
                            <div class="pcf-row"><label>厚度</label>
                                <input id="pcf_thickness" class="pcf-input" type="number" min="0.25" max="32" step="0.25" value="2">
                            </div>
                            <div class="pcf-row"><label>所在平面</label>
                                <select id="pcf_plane" class="pcf-select">
                                    <option value="xy">XY（朝 Z）</option>
                                    <option value="xz">XZ（朝 Y）</option>
                                    <option value="yz">YZ（朝 X）</option>
                                </select>
                            </div>
                            <div class="pcf-row wide"><label>中心位置</label>
                                <div class="pcf-inline">
                                    X <input id="pcf_cx" class="pcf-input" type="number" step="0.25" value="0" style="width:70px">
                                    Y <input id="pcf_cy" class="pcf-input" type="number" step="0.25" value="16" style="width:70px">
                                    Z <input id="pcf_cz" class="pcf-input" type="number" step="0.25" value="0" style="width:70px">
                                    <button type="button" class="btn btn-default" id="pcf_center_selection">以选中方块中心</button>
                                </div>
                            </div>
                            <div class="pcf-row wide"><label>组名称</label>
                                <input id="pcf_group" class="pcf-input" type="text" value="Polygon">
                            </div>
                            <div class="pcf-row wide"><label>视口预览</label>
                                <div class="pcf-inline">
                                    <label><input id="pcf_preview_live" type="checkbox" checked> 实时 ghost 预览</label>
                                    <span class="pcf-hint">青蓝色半透明方块，仅预览、不导出</span>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="pcf-panel">
                        <h4>贴图</h4>
                        <div class="pcf-grid">
                            <div class="pcf-row"><label>贴图模式</label>
                                <select id="pcf_texture" class="pcf-select">
                                    <option value="auto">自动纯色贴图</option>
                                    <option value="current">使用当前贴图</option>
                                    <option value="none">不使用贴图</option>
                                </select>
                            </div>
                            <div class="pcf-row" id="pcf_color_row"><label>纯色</label>
                                <input id="pcf_color" type="color" value="#8d8d96" style="width:48px;height:24px;padding:0">
                            </div>
                            <div class="pcf-row wide" id="pcf_uv_row"><label>UV 区域</label>
                                <div class="pcf-inline">
                                    u1 <input id="pcf_u1" class="pcf-input" type="number" step="1" value="0" style="width:62px">
                                    v1 <input id="pcf_v1" class="pcf-input" type="number" step="1" value="0" style="width:62px">
                                    u2 <input id="pcf_u2" class="pcf-input" type="number" step="1" value="4" style="width:62px">
                                    v2 <input id="pcf_v2" class="pcf-input" type="number" step="1" value="4" style="width:62px">
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="pcf-panel"><div class="pcf-preview"><canvas id="pcf_preview" width="260" height="260"></canvas></div></div>
                    <div class="pcf-hint">八/十六边形的“实心”使用 Shape Generator 的重叠旋转方块算法，空心/轮廓使用旋转边条边框；其它形状用体素或边条。视口里的青蓝 ghost 是实时预览，取消不会留下方块。</div>
                </div>`],
            buttons: ['生成', '取消'],
            onOpen() {
                setTimeout(() => {
                    const root = document.getElementById('pcf_root');
                    if (!root) return;
                    const update = () => {
                        updateGeneratorVisibility();
                    };
                    root.querySelectorAll('input, select').forEach(element => {
                        element.addEventListener('input', update);
                        element.addEventListener('change', update);
                    });
                    const centerButton = document.getElementById('pcf_center_selection');
                    centerButton?.addEventListener('click', () => {
                        const selected = collectSelectedCubes();
                        if (!selected.length) {
                            Blockbench.showQuickMessage('请先选中一个方块。', 2000);
                            return;
                        }
                        const bounds = unionBounds(selected);
                        const center = [0, 1, 2].map(axis => (bounds.min[axis] + bounds.max[axis]) / 2);
                        ['pcf_cx', 'pcf_cy', 'pcf_cz'].forEach((id, index) => {
                            const input = document.getElementById(id);
                            if (input) input.value = center[index];
                        });
                        updateGeneratorVisibility();
                    });
                    updateGeneratorVisibility();
                }, 30);
            },
            onConfirm() {
                clearViewPreview();
                const result = generatePolygon(readGeneratorOptions());
                if (!result.ok) {
                    Blockbench.showQuickMessage(result.error, 3400);
                    scheduleViewPreview(updateGeneratePreview);
                    return false;
                }
                Blockbench.showQuickMessage(`已生成 ${result.cubes} 个方块（${result.group}）`, 2600);
                return true;
            },
            onCancel() {
                clearViewPreview();
                return true;
            },
            onClose() {
                clearViewPreview();
                if (activeToolDialog === dialog) activeToolDialog = null;
                if (viewPreviewTimer) {
                    clearTimeout(viewPreviewTimer);
                    viewPreviewTimer = null;
                }
            },
        });
        activeToolDialog = dialog;
        dialog.show();
    }

    // ==================== 切块对话框 ====================
    function openCutDialog() {
        if (!Project || !Modes.edit) {
            Blockbench.showQuickMessage('请先打开工程并进入编辑模式。', 2400);
            return;
        }
        const cubes = collectSelectedCubes();
        if (!cubes.length) {
            Blockbench.showQuickMessage('请先选中要切分的方块。', 2400);
            return;
        }
        closeActiveToolDialog();
        const dialog = new Dialog({
            id: 'polygon_cut_fill_cut_dialog',
            title: '割补：切块',
            width: 540,
            height: 420,
            lines: [`${DIALOG_STYLE}
                <div class="pcf-root" id="pcf_cut_root">
                    <div class="pcf-panel">
                        <div class="pcf-grid">
                            <div class="pcf-row"><label>切割轴</label>
                                <select id="pcf_cut_axis" class="pcf-select">
                                    <option value="x">X（方块局部）</option>
                                    <option value="y">Y（方块局部）</option>
                                    <option value="z">Z（方块局部）</option>
                                </select>
                            </div>
                            <div class="pcf-row"><label>保留方式</label>
                                <select id="pcf_cut_mode" class="pcf-select">
                                    <option value="both">切成两块</option>
                                    <option value="low">只保留低坐标侧</option>
                                    <option value="high">只保留高坐标侧</option>
                                </select>
                            </div>
                            <div class="pcf-row wide"><label>切割位置</label>
                                <div class="pcf-inline">
                                    <input id="pcf_cut_fraction" class="pcf-range" type="range" min="1" max="99" step="1" value="50" style="flex:1">
                                    <output id="pcf_cut_fraction_value">50%</output>
                                </div>
                            </div>
                            <div class="pcf-row wide"><label>面 UV</label>
                                <div class="pcf-inline">
                                    <label><input id="pcf_cut_remap" type="checkbox" checked> 按比例重映射逐面 UV</label>
                                </div>
                            </div>
                            <div class="pcf-row wide"><label>视口预览</label>
                                <div class="pcf-inline">
                                    <label><input id="pcf_cut_preview_live" type="checkbox" checked> 实时 ghost 预览</label>
                                    <label><input id="pcf_cut_preview_wire" type="checkbox" checked> 线框（不遮模型）</label>
                                    <span class="pcf-hint">蓝 = 低坐标侧，橙 = 高坐标侧</span>
                                </div>
                            </div>
                        </div>
                        <div class="pcf-hint">
                            切割轴使用方块自身的局部轴，因此旋转过的方块也能精确切成两个长方体。盒式 UV 在开启重映射时会自动转为逐面 UV；
                            关闭重映射则保留原 UV（可能会拉伸）。线框预览只画切块边框，不会用半透明方块盖住原模型。
                        </div>
                    </div>
                    <div class="pcf-panel">
                        <div class="pcf-hint">已选中 ${cubes.length} 个方块。</div>
                    </div>
                </div>`],
            buttons: ['切分', '取消'],
            onOpen() {
                setTimeout(() => {
                    const slider = document.getElementById('pcf_cut_fraction');
                    const value = document.getElementById('pcf_cut_fraction_value');
                    if (slider && value) {
                        slider.addEventListener('input', () => { value.textContent = `${slider.value}%`; });
                    }
                    const root = document.getElementById('pcf_cut_root');
                    root?.querySelectorAll('input, select').forEach(element => {
                        element.addEventListener('input', () => scheduleViewPreview(updateCutPreview));
                        element.addEventListener('change', () => scheduleViewPreview(updateCutPreview));
                    });
                    scheduleViewPreview(updateCutPreview);
                }, 20);
            },
            onConfirm() {
                clearViewPreview();
                const result = cutSelectedCubes(readCutOptions());
                if (!result.ok) {
                    Blockbench.showQuickMessage(result.error, 3400);
                    scheduleViewPreview(updateCutPreview);
                    return false;
                }
                Blockbench.showQuickMessage(`已切分 ${result.cuts} 个方块，生成 ${result.newCubes} 个新方块。`, 2800);
                return true;
            },
            onCancel() {
                clearViewPreview();
                return true;
            },
            onClose() {
                clearViewPreview();
                if (activeToolDialog === dialog) activeToolDialog = null;
                if (viewPreviewTimer) {
                    clearTimeout(viewPreviewTimer);
                    viewPreviewTimer = null;
                }
            },
        });
        activeToolDialog = dialog;
        dialog.show();
    }

    // ==================== 补块对话框 ====================
    function openFillDialog() {
        if (!Project || !Modes.edit) {
            Blockbench.showQuickMessage('请先打开工程并进入编辑模式。', 2400);
            return;
        }
        const cubes = collectSelectedCubes();
        if (!cubes.length) {
            Blockbench.showQuickMessage('请先选中方块。', 2400);
            return;
        }
        closeActiveToolDialog();
        const dialog = new Dialog({
            id: 'polygon_cut_fill_fill_dialog',
            title: '割补：补块',
            width: 560,
            height: 460,
            lines: [`${DIALOG_STYLE}
                <div class="pcf-root" id="pcf_fill_root">
                    <div class="pcf-panel">
                        <div class="pcf-grid">
                            <div class="pcf-row"><label>补块方式</label>
                                <select id="pcf_fill_mode" class="pcf-select">
                                    <option value="connect">连接两个方块（补缝隙）</option>
                                    <option value="range">填充选择范围空隙</option>
                                </select>
                            </div>
                            <div class="pcf-row"><label>格子尺寸</label>
                                <input id="pcf_fill_cell" class="pcf-input" type="number" min="0.25" max="16" step="0.25" value="1">
                            </div>
                            <div class="pcf-row"><label>贴图模式</label>
                                <select id="pcf_fill_texture" class="pcf-select">
                                    <option value="follow">跟随第一个选中方块</option>
                                    <option value="auto">自动纯色贴图</option>
                                    <option value="none">不使用贴图</option>
                                </select>
                            </div>
                            <div class="pcf-row"><label>纯色</label>
                                <input id="pcf_fill_color" type="color" value="#8d8d96" style="width:48px;height:24px;padding:0">
                            </div>
                            <div class="pcf-row wide"><label>视口预览</label>
                                <div class="pcf-inline">
                                    <label><input id="pcf_fill_preview_live" type="checkbox" checked> 实时 ghost 预览</label>
                                    <span class="pcf-hint">绿色半透明，仅预览、不导出</span>
                                </div>
                            </div>
                        </div>
                        <div class="pcf-hint">
                            “连接两个方块”需要恰好选中 2 个无旋转方块，会在它们之间的缝隙生成一个连接方块。
                            “填充选择范围”会用格子补齐选中方块包围盒内、未被现有方块占用的空隙。
                            <br>当前选中 ${cubes.length} 个方块。
                        </div>
                    </div>
                </div>`],
            buttons: ['补块', '取消'],
            onOpen() {
                setTimeout(() => {
                    const root = document.getElementById('pcf_fill_root');
                    root?.querySelectorAll('input, select').forEach(element => {
                        element.addEventListener('input', () => scheduleViewPreview(updateFillPreview));
                        element.addEventListener('change', () => scheduleViewPreview(updateFillPreview));
                    });
                    scheduleViewPreview(updateFillPreview);
                }, 20);
            },
            onConfirm() {
                clearViewPreview();
                const result = fillSelectedCubes(readFillOptions());
                if (!result.ok) {
                    Blockbench.showQuickMessage(result.error, 3400);
                    scheduleViewPreview(updateFillPreview);
                    return false;
                }
                Blockbench.showQuickMessage(`已补 ${result.cubes} 个方块。`, 2600);
                return true;
            },
            onCancel() {
                clearViewPreview();
                return true;
            },
            onClose() {
                clearViewPreview();
                if (activeToolDialog === dialog) activeToolDialog = null;
                if (viewPreviewTimer) {
                    clearTimeout(viewPreviewTimer);
                    viewPreviewTimer = null;
                }
            },
        });
        activeToolDialog = dialog;
        dialog.show();
    }

    // ==================== 点式工具悬浮窗 ====================
    let pointPanel = null;
    let pointPanelHandle = null;
    let pointPanelCleanup = [];
    let pointPanelPosition = null;

    const POINT_PANEL_STYLE = `
        <style>
            .pcf-float { position: fixed; z-index: 10050; width: 380px; max-width: calc(100vw - 16px); max-height: calc(100vh - 32px); display: flex; flex-direction: column; background: var(--color-background, #1e1e1e); color: var(--color-text, #ddd); border: 1px solid var(--color-border, #555); border-radius: 8px; box-shadow: 0 14px 36px rgba(0,0,0,.5); overflow: hidden; font-size: 12px; }
            .pcf-float * { box-sizing: border-box; }
            .pcf-float-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; background: var(--color-button, #333); border-bottom: 1px solid var(--color-border, #555); cursor: move; user-select: none; font-weight: 600; }
            .pcf-float-close { background: none; border: 0; color: var(--color-text, #ddd); cursor: pointer; font-size: 18px; line-height: 1; padding: 0 2px; }
            .pcf-float-body { padding: 9px 10px; overflow-y: auto; max-height: calc(100vh - 128px); }
            .pcf-float-footer { display: flex; justify-content: flex-end; gap: 8px; padding: 8px 10px; border-top: 1px solid var(--color-border, #555); background: var(--color-button, #333); }
            .pcf-float .pcf-panel { margin-bottom: 7px; padding: 7px 8px; }
            .pcf-float .pcf-row { grid-template-columns: 72px minmax(0, 1fr); }
            .pcf-float .pcf-preview canvas { max-height: 220px; }
        </style>`;

    function resnapPointFacePoints() {
        if (!pointToolState?.cube) return;
        const options = readPointOptions();
        const info = pointFaceInfo(pointToolState.cube, options.face);
        const snap = Math.max(0, Number(options.snap) || 0);
        pointToolState.points = pointToolState.points.map(point => ({
            u: snap > 1e-6 ? snapFaceLocal(point.u, info.width, snap) : clamp(point.u, 0, info.width),
            v: snap > 1e-6 ? snapFaceLocal(point.v, info.height, snap) : clamp(point.v, 0, info.height),
        }));
    }

    function updatePointPanelTarget() {
        const label = document.getElementById('pcf_point_target');
        if (!label || !pointToolState?.cube) return;
        const cube = pointToolState.cube;
        const size = [0, 1, 2].map(axis => Math.abs(cube.to[axis] - cube.from[axis]));
        label.textContent = `${cube.name || 'Cube'} · ${size.map(value => Number(value.toFixed(3))).join(' × ')}`;
    }

    function pointPanelInput(event) {
        if (!pointToolState) return;
        const id = event.target?.id;
        if (id === 'pcf_point_mode') {
            const nextMode = event.target.value === 'face' ? 'face' : 'plane';
            if (pointToolState.mode !== nextMode) {
                pointToolState.mode = nextMode;
                if (nextMode === 'plane') {
                    if (!pointPickState) startPointPicking();
                } else {
                    stopPointPicking();
                }
            }
        } else if (id === 'pcf_point_face') {
            const face = event.target.value;
            if (pointToolState.face !== face) pointToolState.points = [];
            pointToolState.face = face;
        } else if (id === 'pcf_point_snap') {
            resnapPointFacePoints();
        }
        updatePointVisibility();
        updatePointPreview();
    }

    function pointToolUndo() {
        if (!pointToolState) return;
        if (readValue('pcf_point_mode', 'plane') === 'plane') {
            pointToolState.planePoints.pop();
            if (pointToolState.planePoints.length < 2) pointToolState.planeViewDirection = null;
        } else {
            pointToolState.points.pop();
        }
        updatePointPreview();
    }

    function pointToolClear() {
        if (!pointToolState) return;
        if (readValue('pcf_point_mode', 'plane') === 'plane') {
            pointToolState.planePoints = [];
            pointToolState.planeViewDirection = null;
        } else {
            pointToolState.points = [];
        }
        updatePointPreview();
    }

    function pointToolUseView() {
        if (!pointToolState) return;
        if (pointToolState.planePoints.length < 2) {
            Blockbench.showQuickMessage('先点 2 个点，再用当前视角成面。', 2400);
            return;
        }
        const direction = pointViewDirection();
        if (!direction) {
            Blockbench.showQuickMessage('无法读取当前视角方向。', 2400);
            return;
        }
        pointToolState.planeViewDirection = direction;
        updatePointPreview();
    }

    function applyPointTool() {
        if (!pointToolState?.cube) return;
        if (typeof Cube !== 'undefined' && Array.isArray(Cube.all) && !Cube.all.includes(pointToolState.cube)) {
            Blockbench.showQuickMessage('目标方块已经不在工程里，请重新选择。', 3000);
            closePointPanel();
            return;
        }
        const options = readPointOptions();
        stopPointPicking();
        clearViewPreview();
        clearPointOverlay();
        const result = options.mode === 'plane'
            ? planeCutSelectedCubes({
                cube: pointToolState.cube,
                points: pointToolState.planePoints,
                operation: options.planeOperation,
                step: options.step,
                remapUV: options.remapUV,
                viewDirection: pointToolState.planeViewDirection,
            })
            : pointCutSelectedCubes({
                cube: pointToolState.cube,
                face: options.face,
                points: pointToolState.points,
                operation: options.operation,
                step: options.step,
                snap: options.snap,
                thickness: options.thickness,
                remapUV: options.remapUV,
            });
        if (!result.ok) {
            Blockbench.showQuickMessage(result.error, 3600);
            updatePointPreview();
            return;
        }
        Blockbench.showQuickMessage(
            options.mode === 'plane'
                ? `点对点切面完成：生成 ${result.cubes} 个切块（新增 ${result.newCubes} 个）。`
                : (result.operation === 'add'
                    ? `已向外补 ${result.cubes} 个方块。`
                    : `已生成 ${result.cubes} 个切块（新增 ${result.newCubes} 个）。`),
            3000
        );
        closePointPanel();
    }

    function pointCanvasClick(event) {
        if (event.button !== 0 || !pointToolState || readValue('pcf_point_mode', 'plane') !== 'face') return;
        const canvas = event.currentTarget;
        const rect = canvas.getBoundingClientRect();
        if (!(rect.width > 0) || !(rect.height > 0)) return;
        const x = (event.clientX - rect.left) * (canvas.width / rect.width);
        const y = (event.clientY - rect.top) * (canvas.height / rect.height);
        const info = pointFaceInfo(pointToolState.cube, readValue('pcf_point_face', 'south'));
        const layout = pointCanvasLayout(info, canvas);
        const rawU = (x - layout.ox) / layout.scale;
        const rawV = (layout.oy + info.height * layout.scale - y) / layout.scale;
        if (rawU < -0.5 || rawU > info.width + 0.5 || rawV < -0.5 || rawV > info.height + 0.5) return;
        const snap = Math.max(0, Number(readNumber('pcf_point_snap', 1)) || 0);
        const u = snap > 1e-6 ? snapFaceLocal(rawU, info.width, snap) : clamp(rawU, 0, info.width);
        const v = snap > 1e-6 ? snapFaceLocal(rawV, info.height, snap) : clamp(rawV, 0, info.height);
        if (pointToolState.points.length >= 64) {
            Blockbench.showQuickMessage('最多 64 个点。', 2200);
            return;
        }
        pointToolState.points.push({ u, v });
        updatePointPreview();
    }

    function pointCanvasContext(event) {
        event.preventDefault();
        if (!pointToolState || readValue('pcf_point_mode', 'plane') !== 'face') return;
        pointToolState.points.pop();
        updatePointPreview();
    }

    function bindPointPanel() {
        if (!pointPanel) return;
        pointPanel.querySelectorAll('input, select').forEach(element => {
            element.addEventListener('input', pointPanelInput);
            element.addEventListener('change', pointPanelInput);
        });
        document.getElementById('pcf_point_pick')?.addEventListener('click', startPointPicking);
        document.getElementById('pcf_point_undo')?.addEventListener('click', pointToolUndo);
        document.getElementById('pcf_point_clear')?.addEventListener('click', pointToolClear);
        document.getElementById('pcf_point_view')?.addEventListener('click', pointToolUseView);
        document.getElementById('pcf_point_apply')?.addEventListener('click', applyPointTool);
        document.getElementById('pcf_point_cancel')?.addEventListener('click', closePointPanel);
        document.getElementById('pcf_float_close')?.addEventListener('click', closePointPanel);
        const canvas = document.getElementById('pcf_point_canvas');
        canvas?.addEventListener('click', pointCanvasClick);
        canvas?.addEventListener('contextmenu', pointCanvasContext);
        const title = document.getElementById('pcf_float_title');
        let dragging = null;
        const onMove = event => {
            if (!dragging || !pointPanel) return;
            pointPanel.style.left = `${clamp(event.clientX - dragging.offsetX, 0, Math.max(0, window.innerWidth - pointPanel.offsetWidth))}px`;
            pointPanel.style.top = `${clamp(event.clientY - dragging.offsetY, 0, Math.max(0, window.innerHeight - pointPanel.offsetHeight))}px`;
        };
        const onUp = () => {
            dragging = null;
            document.removeEventListener('pointermove', onMove, true);
            document.removeEventListener('pointerup', onUp, true);
            if (pointPanel) {
                pointPanelPosition = { left: pointPanel.style.left, top: pointPanel.style.top };
            }
        };
        const onDown = event => {
            if (event.button !== 0 || event.target.closest('button') || !pointPanel) return;
            const rect = pointPanel.getBoundingClientRect();
            dragging = { offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top };
            event.preventDefault();
            document.addEventListener('pointermove', onMove, true);
            document.addEventListener('pointerup', onUp, true);
        };
        title?.addEventListener('pointerdown', onDown);
        pointPanelCleanup.push(() => {
            title?.removeEventListener('pointerdown', onDown);
            document.removeEventListener('pointermove', onMove, true);
            document.removeEventListener('pointerup', onUp, true);
        });
    }

    function createPointPanel() {
        if (pointPanel) return;
        pointPanel = document.createElement('div');
        pointPanel.className = 'pcf-root pcf-float';
        pointPanel.id = 'pcf_float';
        pointPanel.innerHTML = `${DIALOG_STYLE}${POINT_PANEL_STYLE}
            <div class="pcf-float-title" id="pcf_float_title">
                <span>割补：点对点切面</span>
                <button type="button" class="pcf-float-close" id="pcf_float_close" title="关闭">×</button>
            </div>
            <div class="pcf-float-body">
                <div class="pcf-panel">
                    <div class="pcf-grid">
                        <div class="pcf-row wide"><label>目标</label><span id="pcf_point_target" class="pcf-hint">—</span></div>
                        <div class="pcf-row wide"><label>模式</label>
                            <select id="pcf_point_mode" class="pcf-select">
                                <option value="plane">点对点切面（2/3 点）</option>
                                <option value="face">面内轮廓（三角/梯形）</option>
                            </select>
                        </div>
                        <div class="pcf-row"><label>细分步长</label>
                            <input id="pcf_point_step" class="pcf-input" type="number" min="0.25" max="16" step="0.25" value="1">
                        </div>
                        <div class="pcf-row"><label>点吸附</label>
                            <input id="pcf_point_snap" class="pcf-input" type="number" min="0" max="8" step="0.25" value="1">
                        </div>
                    </div>
                </div>
                <div class="pcf-panel" id="pcf_plane_section">
                    <div class="pcf-grid">
                        <div class="pcf-row"><label>保留</label>
                            <select id="pcf_plane_op" class="pcf-select">
                                <option value="both">低侧 + 高侧（切开）</option>
                                <option value="low">只保留低侧（青）</option>
                                <option value="high">只保留高侧（橙）</option>
                            </select>
                        </div>
                    </div>
                    <div class="pcf-hint" style="margin-top:4px">点 2 个点 + 当前视角即可成面，点第 3 个点锁定平面；点在方块顶点/边缘会自动吸附。斜切面建议步长 2–4。</div>
                </div>
                <div class="pcf-panel" id="pcf_face_section" style="display:none">
                    <div class="pcf-grid">
                        <div class="pcf-row"><label>切面</label>
                            <select id="pcf_point_face" class="pcf-select">
                                <option value="south">南面 (+Z)</option>
                                <option value="north">北面 (-Z)</option>
                                <option value="east">东面 (+X)</option>
                                <option value="west">西面 (-X)</option>
                                <option value="up">上面 (+Y)</option>
                                <option value="down">下面 (-Y)</option>
                            </select>
                        </div>
                        <div class="pcf-row"><label>操作</label>
                            <select id="pcf_point_op" class="pcf-select">
                                <option value="outside">切除轮廓内（保留外部）</option>
                                <option value="inside">切除轮廓外（保留内部）</option>
                                <option value="both">内外两块都保留</option>
                                <option value="add">向外补块（不切原方块）</option>
                            </select>
                        </div>
                        <div class="pcf-row" id="pcf_point_thickness_row" style="display:none"><label>补块厚度</label>
                            <input id="pcf_point_thickness" class="pcf-input" type="number" min="0.25" max="64" step="0.25" value="2">
                        </div>
                    </div>
                    <div class="pcf-preview" style="margin-top:6px">
                        <canvas id="pcf_point_canvas" width="320" height="220"></canvas>
                    </div>
                </div>
                <div class="pcf-panel">
                    <div class="pcf-actions">
                        <button type="button" class="btn btn-default" id="pcf_point_pick">从视口拾取点</button>
                        <button type="button" class="btn btn-default" id="pcf_point_undo">撤销上一点</button>
                        <button type="button" class="btn btn-default" id="pcf_point_clear">清空点</button>
                        <button type="button" class="btn btn-default" id="pcf_point_view" title="两点切面按当前视角方向重新成面">用当前视角</button>
                        <span class="pcf-hint" id="pcf_point_status">已选 0/3 个点</span>
                    </div>
                </div>
                <div class="pcf-panel">
                    <div class="pcf-row wide"><label>视口预览</label>
                        <div class="pcf-inline">
                            <label><input id="pcf_point_preview_live" type="checkbox" checked> 实时</label>
                            <label><input id="pcf_point_preview_wire" type="checkbox" checked> 线框</label>
                            <label><input id="pcf_point_remap" type="checkbox" checked> 重映射 UV</label>
                        </div>
                    </div>
                    <div class="pcf-hint" id="pcf_plane_info" style="margin-top:5px">在视口点 3 个点确定切面。</div>
                    <div class="pcf-hint" id="pcf_point_message" style="margin-top:4px"></div>
                </div>
                <div class="pcf-hint">
                    点对点切面：2 个点 + 当前视角成面，第 3 个点锁定平面；转动视角后可点“用当前视角”重算。沿主导轴切成高低两侧，斜切面用台阶式方块逼近。
                    面内轮廓：在面画布或视口里点轮廓，三角形 3 点、梯形 4 点。
                    左键点击加点，左键拖动旋转视角；Esc 停止拾取。
                </div>
            </div>
            <div class="pcf-float-footer">
                <button type="button" class="btn btn-default" id="pcf_point_cancel">关闭</button>
                <button type="button" class="btn btn-primary" id="pcf_point_apply">生成</button>
            </div>`;
        document.body.appendChild(pointPanel);
        bindPointPanel();
    }

    function showPointPanel() {
        createPointPanel();
        if (!pointPanel || !pointToolState) return;
        const modeSelect = document.getElementById('pcf_point_mode');
        if (modeSelect) modeSelect.value = pointToolState.mode;
        const faceSelect = document.getElementById('pcf_point_face');
        if (faceSelect) faceSelect.value = pointToolState.face;
        pointPanel.style.display = 'flex';
        updatePointPanelTarget();
        updatePointVisibility();
        const left = pointPanelPosition?.left || `${Math.max(8, window.innerWidth - 396)}px`;
        const top = pointPanelPosition?.top || '88px';
        pointPanel.style.left = left;
        pointPanel.style.top = top;
        const rect = pointPanel.getBoundingClientRect();
        pointPanel.style.left = `${clamp(parseFloat(pointPanel.style.left) || 8, 0, Math.max(0, window.innerWidth - rect.width))}px`;
        pointPanel.style.top = `${clamp(parseFloat(pointPanel.style.top) || 8, 0, Math.max(0, window.innerHeight - rect.height))}px`;
        updatePointPreview();
        if (pointToolState.mode === 'plane') startPointPicking();
    }

    function removePointPanel() {
        for (const cleanup of pointPanelCleanup.splice(0)) {
            try { cleanup(); } catch (error) { /* ignore */ }
        }
        if (pointPanel) {
            pointPanel.remove();
            pointPanel = null;
        }
        if (viewPreviewTimer) {
            clearTimeout(viewPreviewTimer);
            viewPreviewTimer = null;
        }
    }

    function closePointPanel() {
        stopPointPicking();
        clearViewPreview();
        clearPointOverlay();
        removePointPanel();
        pointToolState = null;
        if (pointPanelHandle && activeToolDialog === pointPanelHandle) activeToolDialog = null;
        pointPanelHandle = null;
    }

    function openPointFloat() {
        if (!Project || !Modes.edit) {
            Blockbench.showQuickMessage('请先打开工程并进入编辑模式。', 2400);
            return;
        }
        const cubes = collectSelectedCubes();
        if (cubes.length !== 1) {
            Blockbench.showQuickMessage('点式工具需要恰好选中 1 个方块。', 2600);
            return;
        }
        const target = cubes[0];
        if (!axisAligned(target)) {
            Blockbench.showQuickMessage('点式工具只支持没有旋转的方块（包括父级骨骼旋转为 0）。', 3200);
            return;
        }
        closeActiveToolDialog();
        pointToolState = {
            cube: target,
            mode: 'plane',
            face: 'south',
            points: [],
            planePoints: [],
            planeViewDirection: null,
        };
        if (!pointPanelHandle) pointPanelHandle = { close: closePointPanel };
        activeToolDialog = pointPanelHandle;
        showPointPanel();
    }

    // ==================== MCP ====================
    let mcpQueueEntry = null;
    const mcpDisposers = [];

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
                        console.warn('[polygon_cut_fill] MCP 工具注册失败', error);
                    }
                };
                register({
                    name: 'polygon_cut_fill_generate',
                    description: '在基岩方块工程中生成多边形：正多边形/星形/八边形/十六边形。八/十六边形使用 Shape Generator 的重叠旋转方块算法；其它支持实心体素、空心环、轮廓体素或旋转边条。可指定平面、中心、格子尺寸、厚度和贴图。',
                    parameters: mcp.z.object({
                        shape: mcp.z.enum(['polygon', 'star', 'octagon', 'hexadecagon']).default('polygon'),
                        output: mcp.z.enum(['solid', 'ring', 'outline', 'edges']).default('solid'),
                        count: mcp.z.number().int().min(3).max(128).default(8),
                        radius: mcp.z.number().min(.25).max(64).default(6),
                        innerRadius: mcp.z.number().min(0).max(64).default(0),
                        rotation: mcp.z.number().min(-360).max(360).default(0),
                        cellSize: mcp.z.number().min(.25).max(8).default(1),
                        thickness: mcp.z.number().min(.25).max(32).default(2),
                        barWidth: mcp.z.number().min(.25).max(8).default(1),
                        overlap: mcp.z.number().min(0).max(2).default(.6),
                        plane: mcp.z.enum(['xy', 'xz', 'yz']).default('xy'),
                        center: mcp.z.array(mcp.z.number()).min(3).max(3).optional(),
                        textureMode: mcp.z.enum(['auto', 'current', 'none']).default('auto'),
                        color: mcp.z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#8d8d96'),
                        uvRect: mcp.z.array(mcp.z.number()).min(4).max(4).optional(),
                        groupName: mcp.z.string().optional(),
                    }),
                    annotations: { title: '生成多边形方块' },
                    execute(args) {
                        return json(generatePolygon(args || {}));
                    },
                });
                register({
                    name: 'polygon_cut_fill_cut',
                    description: '沿方块局部 X/Y/Z 轴把选中的方块切成两块，或只保留一侧。可选择按比例重映射逐面 UV。',
                    parameters: mcp.z.object({
                        axis: mcp.z.enum(['x', 'y', 'z']).default('x'),
                        fraction: mcp.z.number().min(.001).max(.999).default(.5),
                        mode: mcp.z.enum(['both', 'low', 'high']).default('both'),
                        remapUV: mcp.z.boolean().default(true),
                    }),
                    annotations: { title: '割补：切块' },
                    execute(args) {
                        return json(cutSelectedCubes(args || {}));
                    },
                });
                register({
                    name: 'polygon_cut_fill_fill',
                    description: '补块：连接两个选中的无旋转方块之间的缝隙，或在选中方块包围盒内用网格填充未被占用的空隙。',
                    parameters: mcp.z.object({
                        mode: mcp.z.enum(['connect', 'range']).default('connect'),
                        cellSize: mcp.z.number().min(.25).max(16).default(1),
                        textureMode: mcp.z.enum(['follow', 'auto', 'none']).default('follow'),
                        color: mcp.z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#8d8d96'),
                    }),
                    annotations: { title: '割补：补块' },
                    execute(args) {
                        return json(fillSelectedCubes(args || {}));
                    },
                });
                register({
                    name: 'polygon_cut_fill_point_cut',
                    description: '点式割补：对选中的 1 个无旋转方块，在指定面上用 3–64 个点围成轮廓（三角形/梯形/多边形），按步长细分为台阶式小方块。支持保留轮廓外、保留轮廓内、内外都保留，或沿面法线向外补块。点坐标相对于所选面左下角。',
                    parameters: mcp.z.object({
                        face: mcp.z.enum(['south', 'north', 'east', 'west', 'up', 'down']).default('south'),
                        points: mcp.z.array(mcp.z.array(mcp.z.number()).min(2).max(2)).min(3).max(64),
                        operation: mcp.z.enum(['outside', 'inside', 'both', 'add']).default('outside'),
                        step: mcp.z.number().min(.25).max(16).default(1),
                        snap: mcp.z.number().min(0).max(8).default(0),
                        thickness: mcp.z.number().min(.25).max(64).default(2),
                        remapUV: mcp.z.boolean().default(true),
                    }),
                    annotations: { title: '点式割补' },
                    execute(args) {
                        return json(pointCutSelectedCubes(args || {}));
                    },
                });
                register({
                    name: 'polygon_cut_fill_plane_cut',
                    description: '三点切面：对选中的 1 个无旋转方块，用 3 个模型坐标点确定切面，沿主导轴把方块切成低侧/高侧，并按步长细分为台阶式小方块。低侧/高侧由主导轴方向定义，可只保留一侧或两块都保留。',
                    parameters: mcp.z.object({
                        points: mcp.z.array(mcp.z.array(mcp.z.number()).min(3).max(3)).min(3).max(3),
                        operation: mcp.z.enum(['both', 'low', 'high']).default('both'),
                        step: mcp.z.number().min(.25).max(16).default(1),
                        remapUV: mcp.z.boolean().default(true),
                    }),
                    annotations: { title: '三点切面' },
                    execute(args) {
                        return json(planeCutSelectedCubes(args || {}));
                    },
                });
                for (const [actionId, name] of [
                    ['polygon_cut_fill_generate', 'polygon_cut_fill_open_generate'],
                    ['polygon_cut_fill_cut', 'polygon_cut_fill_open_cut'],
                    ['polygon_cut_fill_fill', 'polygon_cut_fill_open_fill'],
                    ['polygon_cut_fill_point_cut', 'polygon_cut_fill_open_point'],
                ]) {
                    try {
                        const dispose = mcp.exposeAction(actionId, {
                            name,
                            annotations: { title: '多边形割补建模器' },
                        });
                        if (typeof dispose === 'function') mcpDisposers.push(dispose);
                    } catch (error) {
                        console.warn('[polygon_cut_fill] MCP 动作暴露失败', error);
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
            try { dispose(); } catch (error) { console.warn('[polygon_cut_fill] MCP 工具注销失败', error); }
        }
    }

    // ==================== 注册 ====================
    let actions = [];
    let projectChangeListener = null;

    if (typeof BBPlugin === 'undefined' && typeof Plugin === 'undefined') {
        if (typeof module !== 'undefined') {
            module.exports = {
                polygonVertices,
                polygonEdges,
                pointInPolygon,
                buildInnerVertices,
                buildVoxelCells,
                buildEdgeSpecs,
                buildOverlappingBoxes,
                buildOverlappingPolygonSpecs,
                normalizeGenerateOptions,
                buildPolygonParts,
                generatePolygon,
                cutSelectedCubes,
                fillSelectedCubes,
                buildFillSpecs,
                buildCutPreviewSpecs,
                buildPointCutSpecs,
                pointCutSelectedCubes,
                buildPlaneCutSpecs,
                planeCutSelectedCubes,
                planeCubeIntersection,
                pointFaceInfo,
                rasterizePointPolygon,
                isSimplePolygon,
                computeBoxFaces,
                showViewPreview,
                clearViewPreview,
                showPointOverlay,
                clearPointOverlay,
                previewMatrixForCube,
                buildConnectBox,
                unionBounds,
                makeCutPieces,
                remapFaceUV,
            };
        }
        return;
    }

    const host = typeof BBPlugin !== 'undefined' ? BBPlugin : Plugin;
    host.register(PLUGIN_ID, {
        title: '多边形割补建模器',
        author: 'Codex',
        description: '结合 Shape Generator 的八/十六边形重叠旋转方块算法与 Toolbag 风格的视口 ghost 预览：生成正多边形/星形/八边形/十六边形；切块、补块、点式轮廓与三点切面都带实时预览。点式工具是可拖动的悬浮小窗，支持点对点切面（2 点+当前视角，或 3 点锁定平面），也可在方块面上点三角形/梯形/多边形，按步长细分成台阶式小方块。',
        version: VERSION,
        min_version: '5.2.0',
        variant: 'both',
        icon: 'category',
        onload() {
            const condition = () => Boolean(Project) && Boolean(Modes.edit);
            const register = (id, name, icon, click) => {
                const action = new Action(id, { name, icon, condition, click });
                actions.push(action);
                MenuBar.addAction(action, 'tools');
            };
            register('polygon_cut_fill_generate', '生成多边形（方块）…', 'category', openGenerateDialog);
            register('polygon_cut_fill_cut', '割补：切块…', 'content_cut', openCutDialog);
            register('polygon_cut_fill_fill', '割补：补块…', 'add_box', openFillDialog);
            register('polygon_cut_fill_point_cut', '割补：点对点切面…', 'gesture', openPointFloat);
            installMcpBridge();
            projectChangeListener = () => closeActiveToolDialog();
            Blockbench.on('select_project', projectChangeListener);
            Blockbench.on('close_project', projectChangeListener);
            if (typeof window !== 'undefined') {
                window.PolygonCutFill = {
                    generate: generatePolygon,
                    cut: cutSelectedCubes,
                    fill: fillSelectedCubes,
                    pointCut: pointCutSelectedCubes,
                    buildPointCutSpecs,
                    planeCut: planeCutSelectedCubes,
                    buildPlaneCutSpecs,
                    openGenerate: openGenerateDialog,
                    openCut: openCutDialog,
                    openFill: openFillDialog,
                    openPoint: openPointFloat,
                };
            }
        },
        onunload() {
            try { closeActiveToolDialog(); } catch (error) { /* ignore */ }
            stopPointPicking();
            clearPointOverlay();
            clearViewPreview();
            if (pointToolState) pointToolState = null;
            removeMcpBridge();
            while (actions.length) actions.pop().delete();
            if (projectChangeListener) {
                try {
                    if (typeof Blockbench.removeListener === 'function') {
                        Blockbench.removeListener('select_project', projectChangeListener);
                        Blockbench.removeListener('close_project', projectChangeListener);
                    }
                } catch (error) { /* ignore */ }
                projectChangeListener = null;
            }
            if (typeof window !== 'undefined' && window.PolygonCutFill) delete window.PolygonCutFill;
        },
    });
})();
