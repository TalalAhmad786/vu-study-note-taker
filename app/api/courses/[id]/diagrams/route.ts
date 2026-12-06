import { anthropic } from '@ai-sdk/anthropic';
import { generateText, Output } from 'ai';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCourse, requireUser, route } from '@/lib/auth';
import { repairDiagrams } from '@/lib/diagrams';
import { MODEL } from '@/lib/models';
import { DIAGRAM_READ_SYSTEM } from '@/lib/prompts';
import { fromAiSdkUsage, logUsage } from '@/lib/usage';

// Reads the diagrams on a few slide or page pictures (the client sends a file in batches) and returns,
// for each picture that has one, a description plus a Mermaid redraw, ready to insert into the text.
export const maxDuration = 300;

const Body = z.object({
  images: z.array(z.object({
    label: z.string().max(40),                       // "Slide 5", "Page 12"
    data: z.string().max(3_000_000),                 // base64 JPEG
  })).min(1).max(6),
});

const Schema = z.object({
  pictures: z.array(z.object({
    label: z.string().describe('The label given before the picture, e.g. "Slide 5"'),
    diagrams: z.array(z.object({
      title: z.string(),
      description: z.string().describe('Every label, value, arrow and relationship, so it can be redrawn without seeing it'),
      mermaid: z.string().describe('Mermaid code that redraws it faithfully, without fences; empty if it cannot be drawn in Mermaid'),
    })),
  })),
});

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (req: Request, { params }: Ctx) => {
  const user = await requireUser();
  const { id: courseId } = await params;
  await requireCourse(courseId, user.id);
  const { images } = Body.parse(await req.json());

  const { output, usage } = await generateText({
    model: anthropic(MODEL),
    output: Output.object({ schema: Schema }),
    instructions: DIAGRAM_READ_SYSTEM,
    messages: [{
      role: 'user',
      content: [
        ...images.flatMap(img => [
          { type: 'text' as const, text: `${img.label}:` },
          { type: 'file' as const, data: img.data, mediaType: 'image/jpeg' },
        ]),
        { type: 'text', text: 'Find every diagram and informative image in these pictures, describe it and redraw it.' },
      ],
    }],
    maxOutputTokens: 16000,
    providerOptions: { anthropic: { effort: 'medium' } },
  });
  const usageBase = { userId: user.id, courseId, operation: 'diagrams' as const };
  await logUsage({ ...usageBase, model: MODEL, ...fromAiSdkUsage(usage) });

  // The model sometimes echoes the label with its colon ("Slide 3:"); match it back loosely.
  const labels = new Set(images.map(i => i.label));
  const clean = (l: string) => l.trim().replace(/[:.\s]+$/, '');
  const diagrams = await Promise.all(output.pictures
    .map(p => ({ ...p, label: clean(p.label) }))
    .filter(p => labels.has(p.label) && p.diagrams.length)
    .map(async p => ({
      label: p.label,
      markdown: await repairDiagrams(p.diagrams.map(d => [
        `[Figure on ${p.label}: ${d.title}]`,
        d.description.trim(),
        d.mermaid.trim() ? `\`\`\`mermaid\n${d.mermaid.trim().replace(/^```(?:mermaid)?\s*|```$/g, '').trim()}\n\`\`\`` : '',
      ].filter(Boolean).join('\n')).join('\n\n'), usageBase),
    })));
  return NextResponse.json({ diagrams });
});
