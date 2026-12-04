"""Create appointments without seeding clinical data.

Revision ID: 0004
Revises: 0003
"""

from alembic import op
import sqlalchemy as sa

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "appointments",
        sa.Column("appointment_id", sa.Uuid(), nullable=False),
        sa.Column("patient_id", sa.Uuid(), nullable=False),
        sa.Column("physician_id", sa.Integer(), nullable=False),
        sa.Column("start_time", sa.DateTime(), nullable=False),
        sa.Column("end_time", sa.DateTime(), nullable=False),
        sa.Column(
            "status",
            sa.Enum("scheduled", "cancelled", "completed", name="appointment_status",
                    native_enum=False, create_constraint=True),
            nullable=False, server_default="scheduled",
        ),
        sa.Column("reason", sa.String(1000), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.current_timestamp()),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.current_timestamp()),
        sa.PrimaryKeyConstraint("appointment_id"),
        sa.ForeignKeyConstraint(["patient_id"], ["patients.patient_id"],
                                name="fk_appointments_patient", ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["physician_id"], ["users.id"],
                                name="fk_appointments_physician", ondelete="RESTRICT"),
        sa.CheckConstraint("end_time > start_time", name="ck_appointments_time_order"),
    )
    op.create_index("ix_appointments_physician_slot", "appointments",
                    ["physician_id", "status", "start_time", "end_time"])
    op.create_index("ix_appointments_patient_slot", "appointments",
                    ["patient_id", "status", "start_time", "end_time"])


def downgrade() -> None:
    op.drop_table("appointments")
