// 删除墓碑：用户删掉的课程默认不被自动导入/重构复活。
// 只有显式动作（手动导入同名课、重建技能课、一键加入建议课）
// 才清除墓碑。删除发生在墓碑功能上线之前的课程没有墓碑行，
// 靠重建动作的显式对账处理，不做猜测性补墓碑。
import type { Ctx } from "@hatch/space-sdk";
import { and, eq } from "drizzle-orm";
import * as schema from "./schema";

const norm = (name: string) => name.trim();

export async function tombstonedCourseNames(ctx: Ctx): Promise<Set<string>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({ courseName: schema.deletionTombstones.courseName })
    .from(schema.deletionTombstones)
    .where(eq(schema.deletionTombstones.scope, "course"));
  return new Set(rows.map((r) => norm(r.courseName)));
}

export async function isCourseTombstoned(
  ctx: Ctx,
  name: string,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({ id: schema.deletionTombstones.id })
    .from(schema.deletionTombstones)
    .where(
      and(
        eq(schema.deletionTombstones.scope, "course"),
        eq(schema.deletionTombstones.courseName, norm(name)),
      ),
    );
  return rows.length > 0;
}

export async function recordCourseTombstone(
  ctx: Ctx,
  course: { name: string; courseType?: string | null; skillChain?: string | null },
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const name = norm(course.name);
  const existing = await db
    .select({ id: schema.deletionTombstones.id })
    .from(schema.deletionTombstones)
    .where(
      and(
        eq(schema.deletionTombstones.scope, "course"),
        eq(schema.deletionTombstones.courseName, name),
        eq(schema.deletionTombstones.itemKey, ""),
      ),
    );
  const now = new Date();
  if (existing[0]) {
    await db
      .update(schema.deletionTombstones)
      .set({
        title: name,
        courseType: course.courseType ?? null,
        skillChain: course.skillChain ?? null,
        deletedAt: now,
      })
      .where(eq(schema.deletionTombstones.id, existing[0].id));
    return;
  }
  await db.insert(schema.deletionTombstones).values({
    id: `tomb-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    scope: "course",
    courseName: name,
    itemKey: "",
    title: name,
    courseType: course.courseType ?? null,
    skillChain: course.skillChain ?? null,
    deletedAt: now,
  });
}

/** 显式重建/手动导入时清除墓碑，返回清掉的条数。 */
export async function clearCourseTombstones(
  ctx: Ctx,
  names: string[],
): Promise<number> {
  const db = ctx.db<typeof schema>();
  let cleared = 0;
  for (const name of names) {
    const rows = await db
      .select({ id: schema.deletionTombstones.id })
      .from(schema.deletionTombstones)
      .where(
        and(
          eq(schema.deletionTombstones.scope, "course"),
          eq(schema.deletionTombstones.courseName, norm(name)),
        ),
      );
    for (const row of rows) {
      await db
        .delete(schema.deletionTombstones)
        .where(eq(schema.deletionTombstones.id, row.id));
      cleared += 1;
    }
  }
  return cleared;
}
