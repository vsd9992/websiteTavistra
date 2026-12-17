import React, { useState } from "react";
import { StaffUser } from "../data";
import {
  StaffRole,
  ROLE_TAB_PERMISSIONS,
  ROLE_ACTION_PERMISSIONS,
  isActionPermitted,
} from "../rbac";

interface TeamRbacPanelProps {
  staffDirectory: StaffUser[];
  currentStaff: StaffUser;
  onSaveStaffDirectory: (nextList: StaffUser[]) => Promise<void>;
  onSelectStaff: (staffId: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const ROLE_DESCRIPTIONS: Record<StaffRole, { label: string; summary: string; badgeClass: string }> = {
  SUPER_ADMIN: {
    label: "Super Administrator",
    summary: "Unrestricted control over finances, refunds, workshop release, governance, backups, and team access.",
    badgeClass: "badge-warm",
  },
  COMMERCE_ADMIN: {
    label: "Commerce Admin",
    summary: "Manages orders, quotes/proposals, catalogue, warehouse ledger, pincode zones, and dispatch AWB.",
    badgeClass: "badge-info",
  },
  PRODUCTION_STAFF: {
    label: "Production Staff",
    summary: "Authorizes Day-8 workshop release, uploads QC inspection photos, adjusts inventory, and hands off dispatch.",
    badgeClass: "badge-warning",
  },
  SUPPORT_STAFF: {
    label: "Support Specialist",
    summary: "Handles client care tickets, patron concierge messages, and pre-production order cancellation triage.",
    badgeClass: "badge-success",
  },
};

export function TeamRbacPanel({
  staffDirectory,
  currentStaff,
  onSaveStaffDirectory,
  onSelectStaff,
  onNotify,
}: TeamRbacPanelProps) {
  const canEditTeam = isActionPermitted(currentStaff.role, "SETTINGS_MUTATE");
  const [isAdding, setIsAdding] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<StaffRole>("SUPPORT_STAFF");
  const [newRoleLabel, setNewRoleLabel] = useState("");

  const computeInitials = (name: string) => {
    const parts = name
      .replace(/\(.*?\)/g, "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return "ST";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditTeam) {
      onNotify("Only Super Administrator may modify the staff directory.", true);
      return;
    }
    const cleanName = newName.trim();
    const cleanEmail = newEmail.trim().toLowerCase();
    if (!cleanName || !cleanEmail.includes("@")) {
      onNotify("Valid staff name and studio email are required.", true);
      return;
    }
    if (staffDirectory.some((s) => s.email.toLowerCase() === cleanEmail)) {
      onNotify(`Staff account ${cleanEmail} already exists in the directory.`, true);
      return;
    }

    const member: StaffUser = {
      id: `usr_staff_${Date.now()}`,
      name: cleanName,
      email: cleanEmail,
      role: newRole,
      roleLabel: newRoleLabel.trim() || `${ROLE_DESCRIPTIONS[newRole].label} · Studio Operations`,
      avatarInitials: computeInitials(cleanName),
    };

    setIsSaving(true);
    try {
      await onSaveStaffDirectory([...staffDirectory, member]);
      setNewName("");
      setNewEmail("");
      setNewRoleLabel("");
      setIsAdding(false);
      onNotify(`Added ${member.name} (${member.role}) to Studio Staff Directory.`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleRoleChange = async (staffId: string, nextRole: StaffRole) => {
    if (!canEditTeam) {
      onNotify("Only Super Administrator may reassign staff roles.", true);
      return;
    }
    setIsSaving(true);
    try {
      const updated = staffDirectory.map((s) =>
        s.id === staffId
          ? {
              ...s,
              role: nextRole,
              roleLabel: `${ROLE_DESCRIPTIONS[nextRole].label} · Studio Operations`,
            }
          : s
      );
      await onSaveStaffDirectory(updated);
      onNotify(`Updated role assignment to ${nextRole}.`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveStaff = async (staffId: string) => {
    if (!canEditTeam) {
      onNotify("Only Super Administrator may remove staff accounts.", true);
      return;
    }
    if (staffId === currentStaff.id) {
      onNotify("Switch active operator identity before removing this profile.", true);
      return;
    }
    if (staffDirectory.length <= 1) {
      onNotify("At least one Super Administrator profile must remain active.", true);
      return;
    }
    setIsSaving(true);
    try {
      await onSaveStaffDirectory(staffDirectory.filter((s) => s.id !== staffId));
      onNotify("Staff profile removed from directory.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-theme pb-3">
        <div>
          <h2 className="text-base font-bold ink-primary">Staff Roster &amp; Access Control (RBAC)</h2>
          <p className="text-xs ink-secondary">
            Manage authorized studio operators, assign workspace roles, and audit active operational capabilities.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIsAdding((v) => !v)}
          disabled={!canEditTeam}
          className="btn-raised btn-raised-primary px-4 py-2 text-xs font-bold shrink-0"
        >
          {isAdding ? "✕ Cancel New Staff" : "+ Add Staff Member"}
        </button>
      </div>

      {/* Add Staff Form */}
      {isAdding && (
        <form
          onSubmit={handleAddStaff}
          className="surface-card rounded-2xl p-5 space-y-4"
        >
          <h3 className="text-xs font-bold uppercase tracking-wider ink-accent">
            Provision New Studio Staff Identity
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label htmlFor="rbac-new-name" className="block text-[11px] font-semibold ink-secondary mb-1">
                Full Name *
              </label>
              <input
                id="rbac-new-name"
                name="staffName"
                type="text"
                required
                placeholder="e.g. Meera Nair (Logistics)"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="input-theme w-full px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="rbac-new-email" className="block text-[11px] font-semibold ink-secondary mb-1">
                Studio Email *
              </label>
              <input
                id="rbac-new-email"
                name="staffEmail"
                type="email"
                required
                placeholder="ops@tavistra.in"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="input-theme w-full px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="rbac-new-role" className="block text-[11px] font-semibold ink-secondary mb-1">
                Assigned RBAC Role *
              </label>
              <select
                id="rbac-new-role"
                name="staffRole"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as StaffRole)}
                className="input-theme w-full px-3 py-2 text-xs font-semibold"
              >
                <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                <option value="COMMERCE_ADMIN">COMMERCE_ADMIN</option>
                <option value="PRODUCTION_STAFF">PRODUCTION_STAFF</option>
                <option value="SUPPORT_STAFF">SUPPORT_STAFF</option>
              </select>
            </div>
            <div>
              <label htmlFor="rbac-new-title" className="block text-[11px] font-semibold ink-secondary mb-1">
                Functional Designation
              </label>
              <input
                id="rbac-new-title"
                name="staffDesignation"
                type="text"
                placeholder="e.g. Dispatch Coordinator"
                value={newRoleLabel}
                onChange={(e) => setNewRoleLabel(e.target.value)}
                className="input-theme w-full px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setIsAdding(false)}
              className="btn-raised btn-raised-neutral px-3.5 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="btn-raised btn-raised-emerald px-4 py-2 text-xs font-bold"
            >
              {isSaving ? "Saving..." : "Save Staff Profile"}
            </button>
          </div>
        </form>
      )}

      {/* Active Staff Roster Table */}
      <div className="surface-card rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-theme flex items-center justify-between">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider ink-primary">
              Configured Studio Personnel ({staffDirectory.length})
            </h3>
            <p className="text-[11px] ink-secondary">
              Persisted to PostgreSQL System Settings · Controls header session switcher and audit log attribution.
            </p>
          </div>
          {!canEditTeam && (
            <span className="badge-warning px-2.5 py-1 rounded-lg text-[10px] font-bold">
              Read-Only (Requires SUPER_ADMIN)
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="surface-table-head text-[11px] uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4">Staff Member</th>
                <th className="py-3 px-4">Studio Email</th>
                <th className="py-3 px-4">Authority Role</th>
                <th className="py-3 px-4">Accessible Workspaces</th>
                <th className="py-3 px-4 text-right">Session &amp; Manage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-theme">
              {staffDirectory.map((staff) => {
                const isCurrent = staff.id === currentStaff.id;
                const workspaces = ROLE_TAB_PERMISSIONS[staff.role] || [];
                const roleMeta = ROLE_DESCRIPTIONS[staff.role];

                return (
                  <tr key={staff.id} className="surface-row-hover transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2.5">
                        <span className="btn-raised btn-raised-sand h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0">
                          {staff.avatarInitials}
                        </span>
                        <div>
                          <div className="font-bold ink-primary flex items-center gap-1.5">
                            <span>{staff.name}</span>
                            {isCurrent && (
                              <span className="badge-success px-1.5 py-0.2 rounded text-[9px] font-bold">
                                Active Session
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] ink-muted">{staff.roleLabel}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs ink-secondary">{staff.email}</td>
                    <td className="py-3.5 px-4">
                      {canEditTeam ? (
                        <select
                          id={`staff-role-${staff.id}`}
                          name={`staffRole_${staff.id}`}
                          aria-label={`Assign role for ${staff.name}`}
                          value={staff.role}
                          disabled={isSaving}
                          onChange={(e) => handleRoleChange(staff.id, e.target.value as StaffRole)}
                          className="input-theme px-2.5 py-1 text-xs font-semibold"
                        >
                          <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                          <option value="COMMERCE_ADMIN">COMMERCE_ADMIN</option>
                          <option value="PRODUCTION_STAFF">PRODUCTION_STAFF</option>
                          <option value="SUPPORT_STAFF">SUPPORT_STAFF</option>
                        </select>
                      ) : (
                        <span className={`${roleMeta.badgeClass} px-2 py-0.5 rounded text-[10px] font-bold`}>
                          {staff.role}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap gap-1">
                        {workspaces.map((tab) => (
                          <span
                            key={tab}
                            className="badge-neutral px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold"
                          >
                            {tab.replace("_", " ")}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() => onSelectStaff(staff.id)}
                            className="btn-raised btn-raised-neutral px-2.5 py-1 text-[11px] font-semibold"
                          >
                            Switch To →
                          </button>
                        )}
                        {canEditTeam && !isCurrent && (
                          <button
                            type="button"
                            onClick={() => handleRemoveStaff(staff.id)}
                            disabled={isSaving}
                            className="btn-raised btn-raised-danger px-2.5 py-1 text-[11px] font-bold"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Role Capabilities Reference Matrix */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(Object.keys(ROLE_DESCRIPTIONS) as StaffRole[]).map((roleKey) => {
          const info = ROLE_DESCRIPTIONS[roleKey];
          const actions = ROLE_ACTION_PERMISSIONS[roleKey] || [];
          return (
            <div key={roleKey} className="surface-card rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className={`${info.badgeClass} px-2.5 py-0.5 rounded-full text-[10px] font-bold`}>
                  {roleKey}
                </span>
                <span className="text-[11px] ink-muted font-mono">
                  {actions.length} Permitted Actions
                </span>
              </div>
              <p className="text-xs ink-secondary leading-relaxed">{info.summary}</p>
              <div className="flex flex-wrap gap-1 pt-1">
                {actions.map((act) => (
                  <span
                    key={act}
                    className="surface-sub px-1.5 py-0.5 rounded text-[9px] font-mono ink-secondary"
                  >
                    {act}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
