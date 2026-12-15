// Paste into a Material "Custom" node. Output Type: CMOT Float 1. Returns 1 when the grass instance is hidden by terrain.
// Inputs (add them in the Custom node's Inputs list, exactly these names):
//   InstancePos   <- Object Position            (the grass instance's pivot, world space)
//   HorizonCam    <- Vector Parameter "HorizonCam"     (set by the component every frame)
//   HorizonParams <- Vector Parameter "HorizonParams"  (512, 64, 20000)
//   TipHeight     <- Scalar Parameter "TipHeight"
//   Culling       <- Scalar Parameter "Culling"
//   Tex           <- Texture Object Parameter "HorizonTex"
float2 dv = InstancePos.xy - HorizonCam.xy;
float d = length(dv);
if (Culling < 0.5 || d < 200.0) return 0.0;
float az = frac(atan2(dv.y, dv.x) / 6.2831853 + 1.0);
int ai = (int)(az * HorizonParams.x) % (int)HorizonParams.x;
float dl = d * 0.97 - 100.0;
int k = (int)min(HorizonParams.y - 1.0, floor(sqrt(max(dl, 0.0) / HorizonParams.z) * HorizonParams.y));
float hz = Tex.Load(int3(ai, k, 0)).r;
return ((InstancePos.z + TipHeight - HorizonCam.z) / d < hz - 0.002) ? 1.0 : 0.0;
