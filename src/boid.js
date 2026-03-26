import * as THREE from 'three'
import { utils } from './util'

const minSpeed = 1
const maxSpeed = 6

const numSamplesForSmoothing = 20

const wanderWeight = 0.2
// Steer towards the average position of nearby boids
const cohesionWeight = 1
// Steers away from nearby boids
const separationWeight = 1
// Adopt the average velocity of bearby boids
const alignmentWeight = 1

const visionRange = 150

const origin = new THREE.Vector3()
const boundaryRadius = 370

const clamp = function (it, min, max) {
  return Math.min(Math.max(it, min), max);
};

export default class Boid {
  constructor(scene, target, position, quaternion, colour, followTarget = false, boidTemplate, instanceIndex, instancedMeshes) {
    this.scene = scene
    this.target = target
    this.instanceIndex = instanceIndex // 记录自己是第几个实例
    this.position = position?position:new THREE.Vector3(0, 0, 0)

    // 【核心修改】不再创建新的 Mesh，而是引用传入的 InstancedMesh 组
    // 我们创建一个虚拟的 Group 只是为了方便统一获取 position/quaternion (虽然实际渲染不靠它)
    // 或者更彻底一点：Boid 类不再持有 mesh 对象用于渲染，只持有数据引用
    // 但为了兼容你原有的 update 逻辑 (this.mesh.position, this.mesh.lookAt)，
    // 我们创建一个 "Dummy Object" 来存储单个 Boid 的变换数据，
    // 然后在 update 结束时，将数据同步回 InstancedMesh。

    this.dummy = new THREE.Object3D();
    this.dummy.position.copy(this.position);
    if (quaternion)
      this.dummy.quaternion.copy(quaternion);

    // 为了兼容原有代码中 this.mesh 的调用，我们将 dummy 伪装成 mesh
    // 注意：这个 mesh 不会被添加到 scene 中，也不会被 renderer 渲染
    // 真正的渲染由 instancedMeshes 完成
    this.mesh = this.dummy;

    // 存储对 InstancedMesh 数组的引用，以便更新矩阵和颜色
    this.instancedMeshes = instancedMeshes;

    // 初始化颜色 (立即更新到 InstancedMesh)
    if (colour !== null) {
      this.setColor(colour);
    }

    this.velocity = new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2);
    this.followTarget = followTarget;
    this.acceleration = new THREE.Vector3();
    this.velocitySamples = [];
    this.wanderTarget = new THREE.Vector3(this.position.x, this.position.y, 300);

    this.debug = false;
    this.counter = 0;
    this.wanderCounter = 0;
    this.arrows = [];

    // 【重要】关于 Geometry 的兼容性
    // 原有代码中 update() 方法用到了 this.geometry 来做射线检测 (Raycaster)
    // InstancedMesh 没有直接的 "单个 geometry" 概念，它是共享的。
    // 我们从模板中提取第一个 Mesh 的 geometry 用于射线检测逻辑
    this.geometry = null;
    if (boidTemplate) {
      boidTemplate.traverse((child) => {
        if (child.isMesh && !this.geometry) {
          this.geometry = child.geometry;
        }
      });
    }
  }

  // 设置实例颜色
  setColor(colorVal) {
    const color = new THREE.Color(colorVal);
    if (this.instancedMeshes) {
      this.instancedMeshes.forEach(imesh => {
        imesh.setColorAt(this.instanceIndex, color);
      });
      // 标记颜色需要更新
      // 注意：如果在每一帧都变色，需要在 animate 循环中调用 imesh.instanceColor.needsUpdate = true
      // 如果颜色不变，这里调用一次即可。如果颜色会变，建议在外部统一管理 needsUpdate
    }
  }

  // 同步数据到 GPU (必须在每一帧 update 后调用)
  updateInstanceMatrix() {
    if (!this.instancedMeshes)
      return;

    // 更新 dummy 的矩阵
    this.dummy.updateMatrix();

    // 将 dummy 的矩阵应用到所有相关的 InstancedMesh 中
    this.instancedMeshes.forEach(imesh => {
      imesh.setMatrixAt(this.instanceIndex, this.dummy.matrix);
    });
  }

  // --- 以下业务逻辑 (update, seek, separation 等) 基本保持不变 ---
  // 因为它们操作的是 this.mesh (现在是 dummy object)，逻辑完全通用

  update(delta, neighbours, obstacles) {
    // ... (原有逻辑完全不变，因为 this.mesh.position 和 this.mesh.lookAt 依然有效) ...
    this.counter++
    this.wanderCounter++

    if (this.target && this.followTarget) {
      var accelerationTowardsTarget = this.seek(delta, this.target.position)
      this.acceleration.add(accelerationTowardsTarget)
    } else {
      if (this.mesh.position.distanceTo(origin) > boundaryRadius) {
        this.acceleration.add(this.wander(delta).multiplyScalar(20))
      } else {
        this.acceleration.add(this.wander(delta).multiplyScalar(wanderWeight))
      }
    }

    this.acceleration.add(this.alignment(delta, neighbours).multiplyScalar(alignmentWeight))
    this.acceleration.add(this.cohesion(delta, neighbours).multiplyScalar(cohesionWeight))
    this.acceleration.add(this.separation(delta, neighbours).multiplyScalar(separationWeight))

    // 射线检测逻辑 (依赖 this.geometry 和 this.mesh.matrix)
    // 注意：this.mesh.matrix 现在是 dummy 的矩阵，它是最新的，所以射线检测依然准确
    if (this.geometry) {
      var originPoint = this.mesh.position.clone();
      const positionAttribute = this.geometry.attributes.position;

      if (positionAttribute && positionAttribute.count > 0) {
        const localVertex = new THREE.Vector3();
        localVertex.fromBufferAttribute(positionAttribute, 0);

        // 应用 dummy 的矩阵来计算世界坐标顶点
        var globalVertex = localVertex.applyMatrix4(this.mesh.matrix);
        var directionVector = globalVertex.sub(this.mesh.position);
        var raycaster = new THREE.Raycaster(originPoint, directionVector.clone().normalize(), 0, visionRange);

        // ... (调试箭头逻辑略，如果需要调试，箭头需要加到 scene，这会增加 DrawCall，建议生产环境关闭) ...
        if (this.debug) {
          // 调试代码保持原样，但要注意性能
          const arrow = new THREE.ArrowHelper(raycaster.ray.direction, raycaster.ray.origin, 50, 0xff0000)
          if (this.counter % 50 === 0) {
            arrow.name = Math.random().toString(36).substring(2, 15)
            this.arrows.push(arrow)
            this.scene.add(arrow);
            if (this.arrows.length > 3) {
              var toBeRemoved = this.arrows.shift()
              this.scene.remove(this.scene.getObjectByName(toBeRemoved.name))
            }
          }
        }

        const obstacleMeshes = obstacles.map(o => {
          return (o.mesh && o.mesh.children && o.mesh.children[0]) ? o.mesh.children[0] : o.mesh;
        }).filter(m => m !== undefined);

        var collisionResults = raycaster.intersectObjects(obstacleMeshes);

        if (collisionResults.length > 0) {
          for (var i = 0; i < utils.sphereCastDirections.length; i++) {
            const direction = utils.sphereCastDirections[i]
            raycaster = new THREE.Raycaster(originPoint, direction, 0, visionRange);
            var spectrumCollision = raycaster.intersectObject(collisionResults[0].object)
            if (spectrumCollision.length === 0) {
              this.acceleration.add(direction.clone().multiplyScalar(100))
              break
            }
          }
        }
      }
    }

    this.applyAcceleration(delta)
    this.lookWhereGoing()

    // 【新增关键步骤】将计算好的位置/旋转同步到 InstancedMesh
    this.updateInstanceMatrix();
  }

  applyAcceleration(delta) {
    this.velocity.add(this.acceleration);
    this.acceleration.set(0, 0, 0);
    this.velocity.clampLength(minSpeed, maxSpeed)
    this.mesh.position.add(this.velocity)
  }

  seek(delta, target) {
    var steerVector = target.clone().sub(this.mesh.position);
    steerVector.normalize()
    steerVector.multiplyScalar(maxSpeed)
    steerVector.sub(this.velocity);
    var maxForce = delta * 5
    steerVector.clampLength(0, maxForce)
    return steerVector
  }

  separation(delta, neighbours, range = 30) {
    const steerVector = new THREE.Vector3();
    var neighbourInRangeCount = 0
    neighbours.forEach(neighbour => {
      if (neighbour.instanceIndex === this.instanceIndex)
        return; // 比较索引而不是 mesh.id
      const distance = neighbour.mesh.position.distanceTo(this.mesh.position)
      if (distance <= range) {
        var diff = this.mesh.position.clone().sub(neighbour.mesh.position)
        diff.divideScalar(distance)
        steerVector.add(diff);
        neighbourInRangeCount++;
      }
    })
    if (neighbourInRangeCount !== 0) {
      steerVector.divideScalar(neighbourInRangeCount)
      steerVector.normalize()
      steerVector.multiplyScalar(maxSpeed)
      var maxForce = delta * 5
      steerVector.clampLength(0, maxForce);
    }
    return steerVector;
  }

  alignment(delta, neighbours, range = 50) {
    let steerVector = new THREE.Vector3();
    const averageDirection = new THREE.Vector3();
    var neighboursInRangeCount = 0;
    neighbours.forEach(neighbour => {
      if (neighbour.instanceIndex === this.instanceIndex)
        return;
      const distance = neighbour.mesh.position.distanceTo(this.mesh.position)
      if (distance <= range) {
        neighboursInRangeCount++
        averageDirection.add(neighbour.velocity.clone());
      }
    })
    if (neighboursInRangeCount > 0) {
      averageDirection.divideScalar(neighboursInRangeCount);
      averageDirection.normalize()
      averageDirection.multiplyScalar(maxSpeed)
      steerVector = averageDirection.sub(this.velocity)
      var maxForce = delta * 5
      steerVector.clampLength(0, maxForce)
    }
    return steerVector;
  }

  cohesion(delta, neighbours, range = 50) {
    const centreOfMass = new THREE.Vector3();
    var neighboursInRangeCount = 0;
    neighbours.forEach(neighbour => {
      if (neighbour.instanceIndex === this.instanceIndex)
        return;
      const distance = neighbour.mesh.position.distanceTo(this.mesh.position)
      if (distance <= range) {
        neighboursInRangeCount++
        centreOfMass.add(neighbour.mesh.position)
      }
    })
    if (neighboursInRangeCount > 0) {
      centreOfMass.divideScalar(neighboursInRangeCount);
      return this.seek(delta, centreOfMass)
    } else {
      return new THREE.Vector3()
    }
  }

  rndCoord(range = 295) {
    return (Math.random() - 0.5) * range * 2
  }

  wander(delta) {
    var distance = this.mesh.position.distanceTo(this.wanderTarget)
    if (distance < 5) {
      this.wanderTarget = new THREE.Vector3(this.rndCoord(), this.rndCoord(), this.rndCoord())
      this.wanderCounter = 0
    } else if (this.wanderCounter > 500) {
      this.wanderTarget = new THREE.Vector3(this.rndCoord(), this.rndCoord(), this.rndCoord())
      this.wanderCounter = 0
    }
    return this.seek(delta, this.wanderTarget)
  }

  lookWhereGoing(smoothing = true) {
    var direction = this.velocity.clone()
    if (smoothing) {
      if (this.velocitySamples.length == numSamplesForSmoothing) {
        this.velocitySamples.shift();
      }
      this.velocitySamples.push(this.velocity.clone());
      direction.set(0, 0, 0);
      this.velocitySamples.forEach(sample => {
        direction.add(sample)
      })
      direction.divideScalar(this.velocitySamples.length)
    }
    direction.add(this.mesh.position);
    this.mesh.lookAt(direction)
  }

}
