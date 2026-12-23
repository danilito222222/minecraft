import * as THREE from 'three'
import { skyState } from './dayNight'
import { Simplex, mulberry32 } from '../world/noise'

/**
 * Scene-level atmosphere: sky dome (gradient shader), sun and moon discs,
 * star field, drifting cloud layer, exponential fog, and the sun/moon
 * directional lights with a PCF shadow map that follows the player.
 */

const SKY_RADIUS = 480 // keeps the dome beyond the far plane ratio of the widened view

const SKY_VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const SKY_FRAG = /* glsl */ `
varying vec3 vWorldDir;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uDuskiness;
void main() {
  float h = clamp(vWorldDir.y * 0.5 + 0.5, 0.0, 1.0);
  float t = pow(clamp(vWorldDir.y, 0.0, 1.0), 0.45);
  vec3 col = mix(uHorizon, uTop, t);
  // sun glow near the horizon at dusk
  float sunAmount = max(dot(normalize(vWorldDir), normalize(uSunDir)), 0.0);
  col += uSunColor * pow(sunAmount, 8.0) * 0.35 * uDuskiness;
  if (vWorldDir.y < 0.0) col = mix(uHorizon, vec3(0.05, 0.06, 0.08), clamp(-vWorldDir.y * 3.0, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
}
`

export class Atmosphere {
  readonly sunLight: THREE.DirectionalLight
  readonly moonLight: THREE.DirectionalLight
  readonly ambient: THREE.AmbientLight
  readonly fog: THREE.FogExp2

  private readonly sky: THREE.Mesh
  private readonly skyUniforms: { uTop: { value: THREE.Color }, uHorizon: { value: THREE.Color }, uSunDir: { value: THREE.Vector3 }, uSunColor: { value: THREE.Color }, uDuskiness: { value: number } }
  private readonly sunDisc: THREE.Mesh
  private readonly moonDisc: THREE.Mesh
  private readonly stars: THREE.Points
  private readonly starsMaterial: THREE.PointsMaterial
  private readonly clouds: THREE.Mesh
  private readonly cloudOffset: THREE.Vector2
  private fogEnabled = true

  constructor(
    private readonly scene: THREE.Scene,
    shadowMapSize = 2048
  ) {
    // fog — halved density so the horizon of the wider render radius stays visible
    this.fog = new THREE.FogExp2(0x88aacc, 0.006)
    this.scene.fog = this.fog

    // lights
    this.ambient = new THREE.AmbientLight(0xffffff, 0.6)
    this.scene.add(this.ambient)

    this.sunLight = new THREE.DirectionalLight(0xffffff, 3)
    this.sunLight.castShadow = true
    this.sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize)
    const cam = this.sunLight.shadow.camera
    cam.near = 1
    cam.far = 260
    cam.left = -80
    cam.right = 80
    cam.top = 80
    cam.bottom = -80
    this.sunLight.shadow.bias = -0.0004
    this.sunLight.shadow.normalBias = 0.02
    this.scene.add(this.sunLight)
    this.scene.add(this.sunLight.target)

    this.moonLight = new THREE.DirectionalLight(0x8899ff, 0)
    this.scene.add(this.moonLight)
    this.scene.add(this.moonLight.target)

    // sky dome
    this.skyUniforms = {
      uTop: { value: new THREE.Color(0.25, 0.45, 0.85) },
      uHorizon: { value: new THREE.Color(0.65, 0.78, 0.92) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 0.6, 0.3) },
      uDuskiness: { value: 0 }
    }
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(SKY_RADIUS, 32, 16),
      new THREE.ShaderMaterial({
        uniforms: this.skyUniforms,
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false
      })
    )
    this.sky.renderOrder = -100
    this.scene.add(this.sky)

    // sun & moon discs
    const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff2cc, fog: false })
    this.sunDisc = new THREE.Mesh(new THREE.CircleGeometry(22, 24), sunMat)
    this.scene.add(this.sunDisc)

    const moonMat = new THREE.MeshBasicMaterial({ color: 0xdfe6ff, fog: false, transparent: true })
    this.moonDisc = new THREE.Mesh(new THREE.CircleGeometry(14, 24), moonMat)
    this.scene.add(this.moonDisc)

    // stars — random points on the upper hemisphere of a large sphere
    const starCount = 1200
    const positions = new Float32Array(starCount * 3)
    const rng = mulberry32(0x51ab7f2e)
    for (let i = 0; i < starCount; i++) {
      // uniform on sphere, keep y > -0.1
      let x = 0
      let y = 0
      let z = 0
      do {
        x = rng() * 2 - 1
        y = rng() * 2 - 1
        z = rng() * 2 - 1
      } while (x * x + y * y + z * z > 1 || y < -0.1)
      const len = Math.hypot(x, y, z) || 1
      positions[i * 3] = (x / len) * SKY_RADIUS * 0.95
      positions[i * 3 + 1] = (y / len) * SKY_RADIUS * 0.95
      positions[i * 3 + 2] = (z / len) * SKY_RADIUS * 0.95
    }
    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    this.starsMaterial = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 1.6,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false
    })
    this.stars = new THREE.Points(starGeo, this.starsMaterial)
    this.stars.renderOrder = -99
    this.scene.add(this.stars)

    // cloud layer: noise-textured plane drifting at y=110
    this.clouds = new THREE.Mesh(
      new THREE.PlaneGeometry(1440, 1440),
      new THREE.MeshBasicMaterial({
        map: makeCloudTexture(),
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide
      })
    )
    this.clouds.rotation.x = -Math.PI / 2
    this.clouds.position.y = 108
    this.clouds.renderOrder = 50
    this.scene.add(this.clouds)
    this.cloudOffset = new THREE.Vector2(0, 0)
  }

  setFogEnabled(on: boolean): void {
    this.fogEnabled = on
    this.scene.fog = on ? this.fog : null
  }

  /** Apply the sky state and follow the player. */
  update(timeOfDay: number, playerPos: THREE.Vector3, dt: number): void {
    const s = skyState(timeOfDay)
    const sunPos = new THREE.Vector3(s.sunDir[0], s.sunDir[1], s.sunDir[2])

    // sky dome and discs centered on the player
    this.sky.position.copy(playerPos)
    this.stars.position.copy(playerPos)
    this.stars.rotation.y += dt * 0.005 // slow celestial drift
    this.starsMaterial.opacity = s.starOpacity

    const discDistance = 320
    this.sunDisc.position.copy(playerPos).addScaledVector(sunPos, discDistance)
    this.sunDisc.lookAt(playerPos)
    ;(this.sunDisc.material as THREE.MeshBasicMaterial).color.setRGB(s.sunColor[0], s.sunColor[1], s.sunColor[2])

    this.moonDisc.position
      .copy(playerPos)
      .addScaledVector(new THREE.Vector3(s.moonDir[0], s.moonDir[1], s.moonDir[2]), discDistance)
    this.moonDisc.lookAt(playerPos)
    ;(this.moonDisc.material as THREE.MeshBasicMaterial).opacity = Math.min(1, s.starOpacity + 0.2)

    // shadow-casting sun follows the player; moon takes over at night
    const lightDistance = 120
    if (s.sunDir[1] > -0.05) {
      this.sunLight.position.copy(playerPos).addScaledVector(sunPos, lightDistance)
      this.sunLight.target.position.copy(playerPos)
      this.sunLight.color.setRGB(s.sunColor[0], s.sunColor[1], s.sunColor[2])
      this.sunLight.intensity = s.sunIntensity
      this.moonLight.intensity = 0
    } else {
      this.moonLight.position
        .copy(playerPos)
        .addScaledVector(new THREE.Vector3(s.moonDir[0], s.moonDir[1], s.moonDir[2]), lightDistance)
      this.moonLight.target.position.copy(playerPos)
      this.moonLight.intensity = s.moonIntensity
      this.sunLight.intensity = 0
    }

    this.ambient.color.setRGB(s.ambientColor[0], s.ambientColor[1], s.ambientColor[2])
    this.ambient.intensity = s.ambientIntensity

    this.skyUniforms.uTop.value.setRGB(s.skyTop[0], s.skyTop[1], s.skyTop[2])
    this.skyUniforms.uHorizon.value.setRGB(s.skyHorizon[0], s.skyHorizon[1], s.skyHorizon[2])
    this.skyUniforms.uSunDir.value.copy(sunPos)
    this.skyUniforms.uSunColor.value.setRGB(s.sunColor[0], s.sunColor[1], s.sunColor[2])
    this.skyUniforms.uDuskiness.value = s.duskiness

    this.fog.color.setRGB(s.fogColor[0], s.fogColor[1], s.fogColor[2])
    this.fog.density = s.fogDensity
    if (!this.fogEnabled) this.fog.density = 0.004 // minimal haze so chunk borders stay hidden

    // clouds drift with the wind
    this.cloudOffset.x += dt * 0.004
    this.cloudOffset.y += dt * 0.001
    const cloudMat = this.clouds.material as THREE.MeshBasicMaterial
    if (cloudMat.map) {
      cloudMat.map.offset.copy(this.cloudOffset)
    }
    this.clouds.position.x = playerPos.x
    this.clouds.position.z = playerPos.z
    // clouds dim at night
    cloudMat.opacity = 0.2 + s.daylight * 0.4
  }
}

function makeCloudTexture(): THREE.CanvasTexture {
  const size = 512
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2D canvas context unavailable')
  const img = ctx.createImageData(size, size)
  const noise = new Simplex(0x0badc0de)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // tileable-ish fbm via 4x frequency wrap
      const n = noise.fbm2(x * 0.012, y * 0.012, 4) * 0.5 + 0.5
      const a = Math.max(0, (n - 0.52) * 3.2)
      const i = (y * size + x) * 4
      img.data[i] = 255
      img.data[i + 1] = 255
      img.data[i + 2] = 255
      img.data[i + 3] = Math.min(255, a * 255)
    }
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(3, 3)
  return tex
}
