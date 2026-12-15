// Horizon Grass for Unreal Engine 5.1+
// Grass chunks that are hidden behind terrain are switched off before they are drawn.
// Every setting and function here is exposed to Blueprints.
#pragma once

#include "CoreMinimal.h"
#include "Components/SceneComponent.h"
#include "Engine/EngineTypes.h"
#include "HorizonGrassComponent.generated.h"

class UInstancedStaticMeshComponent;
class UStaticMesh;
class UMaterialInterface;
class UMaterialInstanceDynamic;
class UTexture2D;

USTRUCT(BlueprintType)
struct FHorizonGrassStats
{
	GENERATED_BODY()

	/** Grass instances inside the grass radius this frame. */
	UPROPERTY(BlueprintReadOnly, Category = "Horizon Grass") int32 InstancesInRange = 0;
	/** Instances in chunks that are switched on (the material still drops single hidden ones). */
	UPROPERTY(BlueprintReadOnly, Category = "Horizon Grass") int32 InstancesSubmitted = 0;
	/** Instances in chunks switched off because hills hide them. */
	UPROPERTY(BlueprintReadOnly, Category = "Horizon Grass") int32 InstancesHorizonCulled = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Horizon Grass") int32 ChunksActive = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Horizon Grass") int32 ChunksHorizonCulled = 0;
	/** CPU time of the horizon pass, milliseconds. */
	UPROPERTY(BlueprintReadOnly, Category = "Horizon Grass") float HorizonPassMs = 0.f;
};

UCLASS(ClassGroup = (Rendering), meta = (BlueprintSpawnableComponent), DisplayName = "Horizon Grass")
class HORIZONGRASS_API UHorizonGrassComponent : public USceneComponent
{
	GENERATED_BODY()

public:
	UHorizonGrassComponent();

	// ---------------- Grass ----------------
	/** The grass clump mesh placed by the system (e.g. GrassClump.obj from the download). */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Grass")
	TObjectPtr<UStaticMesh> GrassMesh;

	/** Material built with the HorizonTest Custom node (see README). Must have "Used with Instanced Static Meshes" ticked. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Grass")
	TObjectPtr<UMaterialInterface> GrassMaterial;

	/** Clumps per square metre close to the camera. Far chunks use fewer. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Grass", meta = (ClampMin = "0.1", ClampMax = "40"))
	float Density = 4.f;

	/** How far grass reaches from the camera, in cm. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Grass", meta = (ClampMin = "1000"))
	float Radius = 12000.f;

	/** Size of one grass chunk, in cm. Culling decides per chunk. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Grass", meta = (ClampMin = "200"))
	float ChunkSize = 1600.f;

	/** Height of the tallest grass tip above the ground, in cm (with MaxScale applied). */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Grass")
	float TipHeight = 80.f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Grass") float MinScale = 0.7f;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Grass") float MaxScale = 1.3f;

	/** Most chunks (re)filled per frame, to avoid hitches when moving fast. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Grass", meta = (ClampMin = "1"))
	int32 MaxChunkFillsPerFrame = 24;

	// ---------------- Terrain ----------------
	/** Side of the square area (cm), centred on this component, whose terrain heights are baked. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Terrain")
	float BakeSize = 51200.f;

	/** Samples per side of the baked height grid. 257 over 512 m = one sample per 2 m. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Terrain", meta = (ClampMin = "33", ClampMax = "2049"))
	int32 BakeResolution = 257;

	/** Collision channel the bake traces hit (your Landscape blocks WorldStatic by default). */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Terrain")
	TEnumAsByte<ECollisionChannel> BakeChannel = ECC_WorldStatic;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Terrain")
	bool bBakeOnBeginPlay = true;

	// ---------------- Culling ----------------
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Culling")
	bool bCullingEnabled = true;

	/** Debug: keep hidden grass on screen and tint it red (needs the ShowRed hookup in the material). */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Horizon Grass|Culling")
	bool bShowCulledRed = false;

	/** Line-trace the terrain into the height grid. Call again after the terrain changes. */
	UFUNCTION(BlueprintCallable, Category = "Horizon Grass")
	void BakeHeightfield();

	UFUNCTION(BlueprintPure, Category = "Horizon Grass")
	FHorizonGrassStats GetStats() const { return Stats; }

	/** Baked terrain height (world Z, cm) at a world X/Y. */
	UFUNCTION(BlueprintPure, Category = "Horizon Grass")
	float GetTerrainHeightAt(float X, float Y) const;

	/** The horizon map: 512 directions x 64 distance rings, one slope per texel. */
	UFUNCTION(BlueprintPure, Category = "Horizon Grass")
	UTexture2D* GetHorizonTexture() const { return HorizonTexture; }

protected:
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;
	virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction) override;

private:
	static constexpr int32 AZ = 512;
	static constexpr int32 RINGS = 64;
	static constexpr float RMAX = 20000.f;   // horizon reach, cm

	struct FChunk
	{
		UInstancedStaticMeshComponent* ISM = nullptr;
		int32 Tier = -1;
		int32 Count = 0;
	};

	UPROPERTY(Transient) TArray<TObjectPtr<UInstancedStaticMeshComponent>> AllISMs;   // keeps them alive for GC
	UPROPERTY(Transient) TObjectPtr<UTexture2D> HorizonTexture;
	UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> MID;

	TMap<FIntPoint, FChunk> Active;
	TArray<UInstancedStaticMeshComponent*> Pool;

	TArray<float> Heights, Horizon, RingD, DirX, DirY, ChMin, ChMax;
	int32 N = 0;
	float Cell = 200.f;
	FVector2D Origin = FVector2D::ZeroVector;
	int32 CGrid = 0;
	FVector Eye = FVector::ZeroVector;
	FHorizonGrassStats Stats;

	void ComputeHorizon(const FVector& C);
	void UploadHorizon();
	bool ChunkHidden(float X0, float Y0, float HiZ) const;
	void FillChunk(FChunk& Chunk, const FIntPoint& Key, int32 Tier);
	UInstancedStaticMeshComponent* AcquireISM();
	int32 RingOf(float D) const;
};
