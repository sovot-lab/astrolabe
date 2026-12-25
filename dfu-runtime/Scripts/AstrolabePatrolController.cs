using DaggerfallWorkshop.Game;
using UnityEngine;

namespace AstrolabeRuntime
{
    /// <summary>
    /// Moves an actor smoothly along inert patrol-paths.json waypoints.
    /// </summary>
    public sealed class AstrolabePatrolController : MonoBehaviour
    {
        private const float ArrivalThreshold = 0.05f;
        private const float TurnSpeedDegreesPerSec = 180f;

        [SerializeField]
        private string patrolPathId;

        [SerializeField]
        private Vector3[] waypoints;

        [SerializeField]
        private float speed = 2.5f;

        [SerializeField]
        private float waitSec = 0.5f;

        [SerializeField]
        private bool loop = true;

        private int currentIndex;
        private int direction = 1;
        private float waitRemaining;
        private bool reachedEnd;
        private CharacterController body;
        private EnemySenses senses;

        public string PatrolPathId
        {
            get { return patrolPathId; }
        }

        public bool IsComplete
        {
            get { return reachedEnd; }
        }

        public void Configure(string pathId, Vector3[] points, float moveSpeed, float pauseSeconds, bool shouldLoop)
        {
            patrolPathId = pathId;
            waypoints = points ?? new Vector3[0];
            speed = moveSpeed > 0f ? moveSpeed : 0f;
            waitSec = pauseSeconds > 0f ? pauseSeconds : 0f;
            loop = shouldLoop;
            currentIndex = 0;
            direction = 1;
            waitRemaining = 0f;
            reachedEnd = waypoints.Length == 0;
            body = GetComponent<CharacterController>();
            senses = GetComponent<EnemySenses>();
        }

        public void ResetPatrol()
        {
            currentIndex = 0;
            direction = 1;
            waitRemaining = 0f;
            reachedEnd = waypoints == null || waypoints.Length == 0;
        }

        private void Update()
        {
            if (reachedEnd || waypoints == null || waypoints.Length == 0 || speed <= 0f)
            {
                return;
            }

            // A foe that sees an opponent leaves its route to Daggerfall Unity's own movement.
            if (senses != null && senses.Target != null)
            {
                return;
            }

            float dt = Mathf.Min(Time.deltaTime, 0.25f);
            if (dt <= 0f)
            {
                return;
            }

            if (waitRemaining > 0f)
            {
                waitRemaining -= dt;
                return;
            }

            Vector3 target = waypoints[currentIndex];
            Vector3 current = transform.position;
            Vector3 delta = target - current;
            if (body != null)
            {
                // Gravity sets the height of a foe on the ground.
                delta.y = 0f;
            }

            float distance = delta.magnitude;

            if (distance <= ArrivalThreshold)
            {
                if (body == null)
                {
                    transform.position = target;
                }

                AdvanceIndex();
                return;
            }

            Vector3 planarDir = new Vector3(delta.x, 0f, delta.z);
            if (planarDir.sqrMagnitude > 0.0001f)
            {
                Quaternion goalRotation = Quaternion.LookRotation(planarDir.normalized, Vector3.up);
                transform.rotation = Quaternion.RotateTowards(
                    transform.rotation,
                    goalRotation,
                    TurnSpeedDegreesPerSec * dt
                );
            }

            if (body != null)
            {
                body.Move(Vector3.ClampMagnitude(delta, speed * dt));
                return;
            }

            transform.position = Vector3.MoveTowards(current, target, speed * dt);
        }

        private void AdvanceIndex()
        {
            waitRemaining = waitSec;
            if (waypoints.Length <= 1)
            {
                return;
            }

            int nextIndex = currentIndex + direction;
            if (nextIndex >= waypoints.Length || nextIndex < 0)
            {
                if (loop)
                {
                    nextIndex = 0;
                }
                else
                {
                    // Non-looping routes ping-pong between the endpoints, matching Walk Mode.
                    direction = -direction;
                    nextIndex = currentIndex + direction;
                }
            }

            currentIndex = nextIndex;
        }
    }
}
