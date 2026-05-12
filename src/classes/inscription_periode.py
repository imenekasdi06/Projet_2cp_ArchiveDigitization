from dataclasses import asdict, dataclass
from datetime import datetime


@dataclass(slots=True)
class InscriptionPeriode:
    id: str | None = None
    inscription_id: str | None = None
    periodepgm_id: str | None = None
    groupe_id: str | None = None
    moy: float | None = None
    rank_periode: int | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict) -> "InscriptionPeriode":
        return cls(**data)
