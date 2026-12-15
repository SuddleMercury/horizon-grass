#include "HorizonGrassComponent.h"

#include "Components/InstancedStaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/World.h"
#include "Kismet/GameplayStatics.h"
#include "Camera/PlayerCameraManager.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "HAL/PlatformTime.h"
#include "Math/RandomStream.h"
#include "RHI.h"
#include "TextureResource.h"

static const float GTiers[4] = { 1.f, 0.5f, 0.25f, 0.12f };

UHorizonGrassComponent::UHorizonGrassComponent()
{
	PrimaryComponentTick.bCanEverTick = true;
	PrimaryComponentTick.TickGroup = TG_PostUpdateWork;   // camera has its final position by now
}

void UHorizonGrassComponent::BeginPlay()
{
	Super::BeginPlay();

	RingD.SetNum(RINGS);
	for (int32 K = 0; K < RINGS; ++K) RingD[K] = RMAX * FMath::Square(float(K) / RINGS);
	DirX.SetNum(AZ); DirY.SetNum(AZ);
	for (int32 A = 0; A < AZ; ++A)
	{
		const float T = (A + 0.5f) / AZ * 2.f * PI;
		DirX[A] = FMath::Cos(T); DirY[A] = FMath::Sin(T);
	}
	Horizon.Init(-1000.f, AZ * RINGS);

	HorizonTexture = UTexture2D::CreateTransient(AZ, RINGS, PF_R32_FLOAT);
	HorizonTexture->Filter = TF_Nearest;
	HorizonTexture->SRGB = false;
	HorizonTexture->CompressionSettings = TC_HDR;
	HorizonTexture->AddressX = TA_Clamp;
	HorizonTexture->AddressY = TA_Clamp;
	HorizonTexture->UpdateResource();
	UploadHorizon();

	if (GrassMaterial)
	{
		MID = UMaterialInstanceDynamic::Create(GrassMaterial, this);
		MID->SetTextureParameterValue(TEXT("HorizonTex"), HorizonTexture);
		MID->SetVectorParameterValue(TEXT("HorizonParams"), FLinearColor(AZ, RINGS, RMAX, 0.f));
	}
	if (bBakeOnBeginPlay) BakeHeightfield();
}

void UHorizonGrassComponent::EndPlay(const EEndPlayReason::Type Reason)
{
	for (UInstancedStaticMeshComponent* ISM : AllISMs)
		if (ISM) ISM->DestroyComponent();
	AllISMs.Empty(); Pool.Empty(); Active.Empty();
	Super::EndPlay(Reason);
}

// ------------------------------------------------------------------ terrain
void UHorizonGrassComponent::BakeHeightfield()
{
	UWorld* World = GetWorld();
	if (!World) return;
	N = BakeResolution;
	Cell = BakeSize / (N - 1);
	const FVector C = GetComponentLocation();
	Origin = FVector2D(C.X - BakeSize * 0.5f, C.Y - BakeSize * 0.5f);
	Heights.SetNumUninitialized(N * N);

	FCollisionQueryParams Params(SCENE_QUERY_STAT(HorizonGrassBake), false, GetOwner());
	for (int32 J = 0; J < N; ++J)
		for (int32 I = 0; I < N; ++I)
		{
			const float X = Origin.X + I * Cell, Y = Origin.Y + J * Cell;
			FHitResult Hit;
			const bool bHit = World->LineTraceSingleByChannel(Hit, FVector(X, Y, C.Z + 200000.f), FVector(X, Y, C.Z - 200000.f), BakeChannel, Params);
			Heights[J * N + I] = bHit ? Hit.ImpactPoint.Z : C.Z;
		}

	// per-chunk height range
	CGrid = FMath::CeilToInt(BakeSize / ChunkSize);
	ChMin.SetNumUninitialized(CGrid * CGrid); ChMax.SetNumUninitialized(CGrid * CGrid);
	const float Step = ChunkSize / Cell;
	for (int32 CJ = 0; CJ < CGrid; ++CJ)
		for (int32 CI = 0; CI < CGrid; ++CI)
		{
			float Lo = TNumericLimits<float>::Max(), Hi = TNumericLimits<float>::Lowest();
			const int32 I0 = FMath::FloorToInt(CI * Step), I1 = FMath::Min(N - 1, FMath::CeilToInt(CI * Step + Step));
			const int32 J0 = FMath::FloorToInt(CJ * Step), J1 = FMath::Min(N - 1, FMath::CeilToInt(CJ * Step + Step));
			for (int32 J = J0; J <= J1; ++J)
				for (int32 I = I0; I <= I1; ++I) { const float H = Heights[J * N + I]; Lo = FMath::Min(Lo, H); Hi = FMath::Max(Hi, H); }
			ChMin[CJ * CGrid + CI] = Lo; ChMax[CJ * CGrid + CI] = Hi;
		}

	// existing chunks were placed on the old heights: refill them
	for (auto& Pair : Active) Pair.Value.Tier = -1;
}

float UHorizonGrassComponent::GetTerrainHeightAt(float X, float Y) const
{
	if (N < 2) return GetComponentLocation().Z;
	const float GX = FMath::Clamp((X - Origin.X) / Cell, 0.f, N - 1.001f);
	const float GY = FMath::Clamp((Y - Origin.Y) / Cell, 0.f, N - 1.001f);
	const int32 I = (int32)GX, J = (int32)GY, K = J * N + I;
	const float FX = GX - I, FY = GY - J;
	const float A = FMath::Lerp(Heights[K], Heights[K + 1], FX);
	const float B = FMath::Lerp(Heights[K + N], Heights[K + N + 1], FX);
	return FMath::Lerp(A, B, FY);
}

// ------------------------------------------------------------------ horizon map
void UHorizonGrassComponent::ComputeHorizon(const FVector& C)
{
	for (int32 A = 0; A < AZ; ++A)
	{
		const float DX = DirX[A], DY = DirY[A];
		float MaxS = -1000.f, R = 75.f;
		int32 K = 0;
		while (K < RINGS)
		{
			while (K < RINGS && RingD[K] <= R) { Horizon[K * AZ + A] = MaxS; ++K; }
			const float S = (GetTerrainHeightAt(C.X + DX * R, C.Y + DY * R) - C.Z) / R;
			MaxS = FMath::Max(MaxS, S);
			R += 50.f + R * 0.012f;
		}
	}
}

void UHorizonGrassComponent::UploadHorizon()
{
	if (!HorizonTexture) return;
	float* Copy = new float[AZ * RINGS];
	FMemory::Memcpy(Copy, Horizon.GetData(), AZ * RINGS * sizeof(float));
	FUpdateTextureRegion2D* Region = new FUpdateTextureRegion2D(0, 0, 0, 0, AZ, RINGS);
	HorizonTexture->UpdateTextureRegions(0, 1, Region, AZ * sizeof(float), sizeof(float), reinterpret_cast<uint8*>(Copy),
		[](uint8* Data, const FUpdateTextureRegion2D* Regions) { delete[] reinterpret_cast<float*>(Data); delete Regions; });
}

int32 UHorizonGrassComponent::RingOf(float D) const
{
	return FMath::Min(RINGS - 1, FMath::FloorToInt(FMath::Sqrt(FMath::Max(D, 0.f) / RMAX) * RINGS));
}

bool UHorizonGrassComponent::ChunkHidden(float X0, float Y0, float HiZ) const
{
	const float NX = FMath::Clamp(Eye.X, X0, X0 + ChunkSize), NY = FMath::Clamp(Eye.Y, Y0, Y0 + ChunkSize);
	const float DMin = FMath::Sqrt(FMath::Square(NX - Eye.X) + FMath::Square(NY - Eye.Y));
	if (DMin < 1000.f) return false;   // never cull right around the player
	const float UC = FMath::Atan2(Y0 + ChunkSize * 0.5f - Eye.Y, X0 + ChunkSize * 0.5f - Eye.X) / (2.f * PI);
	float Lo = 0.f, Hi = 0.f, DMax = 0.f;
	for (int32 Q = 0; Q < 4; ++Q)
	{
		const float PX = X0 + (Q & 1) * ChunkSize, PY = Y0 + (Q >> 1) * ChunkSize;
		DMax = FMath::Max(DMax, FMath::Sqrt(FMath::Square(PX - Eye.X) + FMath::Square(PY - Eye.Y)));
		float DU = FMath::Atan2(PY - Eye.Y, PX - Eye.X) / (2.f * PI) - UC;
		DU -= FMath::RoundToFloat(DU);
		Lo = FMath::Min(Lo, DU); Hi = FMath::Max(Hi, DU);
	}
	const float STip = FMath::Max((HiZ - Eye.Z) / DMin, (HiZ - Eye.Z) / DMax);   // steepest any tip can be
	const int32 K = RingOf(DMin * 0.97f - 100.f);                                  // only terrain in front of the chunk
	for (int32 A = FMath::FloorToInt((UC + Lo) * AZ); A <= FMath::FloorToInt((UC + Hi) * AZ); ++A)
	{
		const int32 AI = ((A % AZ) + AZ) % AZ;
		if (STip >= Horizon[K * AZ + AI] - 0.002f) return false;
	}
	return true;
}

// ------------------------------------------------------------------ chunks
UInstancedStaticMeshComponent* UHorizonGrassComponent::AcquireISM()
{
	if (Pool.Num() > 0) return Pool.Pop();
	UInstancedStaticMeshComponent* ISM = NewObject<UInstancedStaticMeshComponent>(GetOwner(), NAME_None, RF_Transient);
	ISM->SetMobility(EComponentMobility::Movable);
	ISM->SetUsingAbsoluteLocation(true);
	ISM->SetUsingAbsoluteRotation(true);
	ISM->SetUsingAbsoluteScale(true);
	ISM->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	ISM->SetCanEverAffectNavigation(false);
	ISM->SetCastShadow(false);
	ISM->SetStaticMesh(GrassMesh);
	if (MID) ISM->SetMaterial(0, MID);
	ISM->SetupAttachment(this);
	ISM->RegisterComponent();
	ISM->SetWorldTransform(FTransform::Identity);
	AllISMs.Add(ISM);
	return ISM;
}

void UHorizonGrassComponent::FillChunk(FChunk& Chunk, const FIntPoint& Key, int32 Tier)
{
	const float AreaM2 = FMath::Square(ChunkSize / 100.f);
	const int32 Count = FMath::Max(8, FMath::RoundToInt(Density * AreaM2 * GTiers[Tier]));
	const float X0 = Origin.X + Key.X * ChunkSize, Y0 = Origin.Y + Key.Y * ChunkSize;
	FRandomStream Rand(Key.X * 73856093 ^ Key.Y * 19349663);   // same seed per chunk: lower tiers are a prefix of higher ones
	TArray<FTransform> T;
	T.Reserve(Count);
	for (int32 I = 0; I < Count; ++I)
	{
		const float X = X0 + FMath::Frac(0.5f + I * 0.7548776662f) * ChunkSize;   // low-discrepancy, any prefix is evenly spread
		const float Y = Y0 + FMath::Frac(0.5f + I * 0.5698402910f) * ChunkSize;
		const float Yaw = Rand.FRandRange(0.f, 360.f);
		const float S = Rand.FRandRange(MinScale, MaxScale);
		const float Wide = 1.f / FMath::Sqrt(GTiers[Tier]);   // fewer clumps far away -> make them wider, never taller
		T.Add(FTransform(FRotator(0.f, Yaw, 0.f), FVector(X, Y, GetTerrainHeightAt(X, Y)), FVector(S * Wide, S * Wide, S)));
	}
	Chunk.ISM->ClearInstances();
	Chunk.ISM->AddInstances(T, false, true);
	Chunk.Tier = Tier;
	Chunk.Count = Count;
}

void UHorizonGrassComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction)
{
	Super::TickComponent(DeltaTime, TickType, ThisTickFunction);
	if (N < 2 || !GrassMesh) return;
	if (APlayerCameraManager* PCM = UGameplayStatics::GetPlayerCameraManager(this, 0)) Eye = PCM->GetCameraLocation();
	else return;

	const double T0 = FPlatformTime::Seconds();
	if (bCullingEnabled) { ComputeHorizon(Eye); UploadHorizon(); }
	Stats.HorizonPassMs = float((FPlatformTime::Seconds() - T0) * 1000.0);

	if (MID)
	{
		MID->SetVectorParameterValue(TEXT("HorizonCam"), FLinearColor(Eye.X, Eye.Y, Eye.Z, 0.f));
		MID->SetScalarParameterValue(TEXT("Culling"), bCullingEnabled ? 1.f : 0.f);
		MID->SetScalarParameterValue(TEXT("ShowRed"), bShowCulledRed ? 1.f : 0.f);
		MID->SetScalarParameterValue(TEXT("TipHeight"), TipHeight);
	}

	const int32 G = FMath::CeilToInt(Radius / ChunkSize) + 1;
	const int32 CI0 = FMath::FloorToInt((Eye.X - Origin.X) / ChunkSize), CJ0 = FMath::FloorToInt((Eye.Y - Origin.Y) / ChunkSize);
	const float MaxTipZ = TipHeight;
	int32 Fills = 0;
	TSet<FIntPoint> Seen;
	FHorizonGrassStats S; S.HorizonPassMs = Stats.HorizonPassMs;

	for (int32 DJ = -G; DJ <= G; ++DJ)
		for (int32 DI = -G; DI <= G; ++DI)
		{
			const FIntPoint Key(CI0 + DI, CJ0 + DJ);
			if (Key.X < 0 || Key.Y < 0 || Key.X >= CGrid || Key.Y >= CGrid) continue;
			const float X0 = Origin.X + Key.X * ChunkSize, Y0 = Origin.Y + Key.Y * ChunkSize;
			const float NX = FMath::Clamp(Eye.X, X0, X0 + ChunkSize), NY = FMath::Clamp(Eye.Y, Y0, Y0 + ChunkSize);
			if (FMath::Square(NX - Eye.X) + FMath::Square(NY - Eye.Y) > Radius * Radius) continue;

			const float DC = FMath::Max(100.f, FVector2D::Distance(FVector2D(X0 + ChunkSize * 0.5f, Y0 + ChunkSize * 0.5f), FVector2D(Eye.X, Eye.Y)));
			const float Lod = DC < 2500.f ? 1.f : FMath::Max(0.08f, FMath::Pow(2500.f / DC, 1.3f));
			int32 Tier = 0;
			while (Tier < 3 && GTiers[Tier + 1] >= Lod) ++Tier;

			Seen.Add(Key);
			FChunk* Chunk = Active.Find(Key);
			if (!Chunk)
			{
				if (Fills >= MaxChunkFillsPerFrame) continue;
				Chunk = &Active.Add(Key);
				Chunk->ISM = AcquireISM();
			}
			if (Chunk->Tier != Tier && Fills < MaxChunkFillsPerFrame) { FillChunk(*Chunk, Key, Tier); ++Fills; }

			const int32 Ix = Key.Y * CGrid + Key.X;
			const bool bHidden = bCullingEnabled && !bShowCulledRed && ChunkHidden(X0, Y0, ChMax[Ix] + MaxTipZ);
			if (Chunk->ISM->IsVisible() == bHidden) Chunk->ISM->SetVisibility(!bHidden);
			S.InstancesInRange += Chunk->Count;
			S.ChunksActive++;
			if (bHidden) { S.InstancesHorizonCulled += Chunk->Count; S.ChunksHorizonCulled++; }
			else S.InstancesSubmitted += Chunk->Count;
		}

	for (auto It = Active.CreateIterator(); It; ++It)
	{
		if (Seen.Contains(It.Key())) continue;
		It.Value().ISM->ClearInstances();
		It.Value().ISM->SetVisibility(false);
		Pool.Add(It.Value().ISM);
		It.RemoveCurrent();
	}
	Stats = S;
}
