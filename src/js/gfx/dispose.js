// Ownership-aware, once-per-lifetime GPU resource disposal for scenes, views, templates, caches, and session pools.
export const OWNERS = {
  TEMPLATE: 'template',
  CACHE: 'cache',
  SESSION: 'session',
  SCENE: 'scene',
  VIEW: 'view',
};

const SHARED_OWNERS = new Set([OWNERS.TEMPLATE, OWNERS.CACHE, OWNERS.SESSION]);

export function tagOwner(res, owner) {
  if (!res || !owner) return res;
  (res.userData ||= {}).owner = owner;
  return res;
}

export function ownerOf(res) {
  return res?.userData?.owner || null;
}

export function disposeOnce(res, allowedOwners = null) {
  if (!res || typeof res.dispose !== 'function') return false;
  const ud = (res.userData ||= {});
  if (ud._disposed) return false;
  const owner = ud.owner || null;
  if (allowedOwners) {
    if (owner && !allowedOwners.includes(owner)) return false;
  } else if (owner && SHARED_OWNERS.has(owner)) {
    return false;
  }
  ud._disposed = true;
  res.dispose();
  return true;
}

export function disposeMaterialTextures(mat, allowedOwners = null) {
  let textures = 0;
  if (!mat) return textures;
  if (mat.map && disposeOnce(mat.map, allowedOwners)) textures++;
  if (mat.uniforms) {
    for (const u of Object.values(mat.uniforms)) {
      const v = u && u.value;
      if (v && v.isTexture && disposeOnce(v, allowedOwners)) textures++;
    }
  }
  return textures;
}

export function disposeTree(root, opts = {}) {
  const counts = { geometries: 0, materials: 0, textures: 0 };
  if (!root || typeof root.traverse !== 'function') return counts;
  const allowed = opts.allowedOwners || null;
  const geos = new Set();
  const mats = new Set();
  root.traverse((n) => {
    if (n.geometry) geos.add(n.geometry);
    if (n.material) {
      if (Array.isArray(n.material)) {
        for (const m of n.material) if (m) mats.add(m);
      } else {
        mats.add(n.material);
      }
    }
    if (n.userData?.depthMat) mats.add(n.userData.depthMat);
  });
  for (const m of mats) {
    counts.textures += disposeMaterialTextures(m, allowed);
    if (disposeOnce(m, allowed)) counts.materials++;
  }
  for (const g of geos) {
    if (disposeOnce(g, allowed)) counts.geometries++;
  }
  return counts;
}
