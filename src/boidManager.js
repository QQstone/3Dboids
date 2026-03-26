import * as THREE from 'three'
import Boid from './boid';
import { GLTFLoader } from 'three/examples/jsm/Addons.js';

export default class BoidManager {
  /**
   *
   * @param {*} numberOfBoids
   * @param {*} obstacles other obstacles in the world to consider when avoiding collisions
   * @param {*} target a target for all boids to move towards
   */
  constructor(scene, numberOfBoids = 20, obstacles = [], target = null) {

    // create the boids
    this.boidTemplate = null
    this.initBoids(scene, numberOfBoids, target)

    // for each boid, add the other boids to its collidableMeshList, and also add
    // the meshes from the common collidableMeshList

    this.obstacles = obstacles
  }

  async initBoids(scene, numberOfBoids, target) {
    this.boids = this.boids || [];
    await this.loadBoidModel()

    const meshesToInstance = [];
    this.boidTemplate.traverse((child) => {
      if (child.isMesh) meshesToInstance.push(child);
    });

    this.instancedMeshes = meshesToInstance.map(sourceMesh => {
      // 扩大geometry
      const geometry = sourceMesh.geometry.clone();

      const scaleSize = 10.0;
      const positionAttribute = geometry.attributes.position;
      const count = positionAttribute.count;

      // 遍历所有顶点，直接乘以缩放系数
      for (let i = 0; i < count; i++) {
        const x = positionAttribute.getX(i);
        const y = positionAttribute.getY(i);
        const z = positionAttribute.getZ(i);

        positionAttribute.setXYZ(i, x * scaleSize, y * scaleSize, z * scaleSize);
      }

      // 标记属性需要更新
      positionAttribute.needsUpdate = true;

      // 重新计算法线和包围盒 (重要，否则光照和射线检测会出错)
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();

      const imesh = new THREE.InstancedMesh(
        geometry, // 使用缩放后的几何体
        sourceMesh.material,
        numberOfBoids
      );
      imesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(imesh); // 添加到场景
      return imesh;
    });

    var randomX, randomY, randomZ, colour, followTarget, quaternion

    for (let i = 0; i < numberOfBoids; i++) {
      randomX = Math.random() * 250 - 125
      randomY = Math.random() * 250 - 125
      randomZ = Math.random() * 250 - 125
      colour = null // will use default color in getBoid
      followTarget = false
      quaternion = null

      // reference boid
      if (i === 0) {
        randomX = 0
        randomY = 0
        randomZ = 0
        colour = 0xffc600
        // followTarget = true
        quaternion = null
      }

      var position = new THREE.Vector3(randomX, randomY, randomZ)

      var boid = //new Boid(scene, target, position, quaternion, colour, followTarget);
        new Boid(scene, target, position, quaternion, colour, followTarget, this.boidTemplate, i, this.instancedMeshes);
      this.boids.push(boid)
    }

    // 初始化完成后，强制更新一次矩阵和颜色，确保第一帧可见
    this.instancedMeshes.forEach(imesh => {
      imesh.instanceMatrix.needsUpdate = true;
      if (imesh.instanceColor) imesh.instanceColor.needsUpdate = true;
    });
  }

  update(delta) {
    this.boids.forEach(boid => {
      boid.update(delta, this.boids, this.obstacles)
    })

    this.instancedMeshes.forEach(imesh => {
      imesh.instanceMatrix.needsUpdate = true;
      // 如果颜色在运行时也会变，这里也需要更新
      if (imesh.instanceColor) imesh.instanceColor.needsUpdate = true;
    });
  }

  async loadBoidModel() {
    return new Promise((resolve, reject) => {
      const loader = new GLTFLoader();
      // 假设你的模型在 public/models/bird.glb 或 .gltf
      loader.load(
        './mushroom_friend/scene.gltf', // 替换为你的实际路径
        (gltf) => {
          // 1. 获取模型中的第一个 Mesh (假设模型只包含一个主体)
          // 如果模型是一个 Group 包含多个 Mesh，你可能需要遍历 gltf.scene.children
          this.boidTemplate = gltf.scene;

          // 如果模型太大，可以在这里统一缩小比例
          // this.boidTemplate.scale.set(0.01, 0.01, 0.01); useless

          // 3. 如果需要统一修改颜色，可以遍历模板的所有 Mesh
          this.boidTemplate.traverse((child) => {
            if (child.isMesh) {
              child.material.metalness = 0.1;
              child.material.roughness = 0.5;

              // 如果模型原本有透明通道但未开启，可以在这里强制开启
              // if (child.material.map && child.material.map.alphaMap) {
              //   child.material.transparent = true;
              // }
            }
          });

          this.isModelLoaded = true;
          console.log('Boid model loaded successfully');
          resolve()

          // 如果此时已经有等待创建的 Boids，可以在这里触发重新构建
        },
        undefined,
        (error) => {
          console.error('An error happened loading the boid model:', error);
          // 降级处理：如果加载失败，可以标记回退到使用简单的几何体
          this.isModelLoaded = false;
          reject()
        }
      );
    })
  }
}