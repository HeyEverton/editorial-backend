import { Response } from 'express';
import { prisma } from '../../shared/prisma.js';
import { generateUlid } from '../../shared/ulid.js';
import { applyBrandingRules } from '../payments/planLimits.js';
import { AuthRequest } from '../auth/auth.middleware.js';

async function enforceWhiteLabelLimit(userId: string, content: any): Promise<any> {
    if (!content || typeof content !== 'object') return content || {};

    const user = await prisma.user.findUnique({
        where: { id: userId },
        include: { role: true, plan: true }
    });

    return applyBrandingRules(user, content);
}

export async function createProject(req: AuthRequest, res: Response) {
    try {
        const { name, shortDescription, content, clientId, isEdited } = req.body;

        if (!name) {
            return res.status(400).json({
                error: 'Dados inválidos',
                message: 'O nome do projeto é obrigatório.'
            });
        }

        let validatedClientId: string | null = null;
        if (clientId && typeof clientId === 'string') {
            const clientExists = await prisma.clientBrandKit.findFirst({
                where: { id: clientId, userId: req.user.id },
                select: { id: true }
            });
            if (clientExists) {
                validatedClientId = clientExists.id;
            }
        }

        const sanitizedContent = await enforceWhiteLabelLimit(req.user.id, content);

        const wasManuallyEdited = Boolean(isEdited);

        const project = await prisma.project.create({
            data: {
                id: generateUlid(),
                name,
                shortDescription: shortDescription || '',
                content: sanitizedContent,
                userId: req.user.id,
                clientId: validatedClientId,
                isEdited: wasManuallyEdited,
                editedAt: wasManuallyEdited ? new Date() : null,
            },
            include: {
                client: { select: { id: true, name: true, niche: true, whatsapp: true } },
                sessionFeedbacks: { orderBy: { sessionIndex: 'asc' } }
            }
        });

        // Incrementar o total acumulado de projetos criados pelo usuário (sem estorno em deleções)
        await prisma.user.update({
            where: { id: req.user.id },
            data: {
                projectsCreatedTotal: { increment: 1 }
            }
        }).catch(err => console.error('[Project Count Increment Error]', err));

        res.status(201).json(project);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            error: 'Erro interno',
            message: 'Erro ao criar projeto.'
        });
    }
}

export async function getProjects(req: AuthRequest, res: Response) {
    try {
        const projects = await prisma.project.findMany({
            where: { userId: req.user.id },
            orderBy: { updatedAt: 'desc' },
            include: {
                client: { select: { id: true, name: true, niche: true, whatsapp: true } },
                sessionFeedbacks: { orderBy: { sessionIndex: 'asc' } }
            }
        });

        res.json(projects);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            error: 'Erro interno',
            message: 'Erro ao buscar projetos.'
        });
    }
}

export async function getProjectById(req: AuthRequest, res: Response) {
    try {
        const { id } = req.params;

        const project = await prisma.project.findFirst({
            where: {
                id: String(id),
                userId: req.user.id
            },
            include: {
                client: { select: { id: true, name: true, niche: true, whatsapp: true } },
                sessionFeedbacks: { orderBy: { sessionIndex: 'asc' } }
            }
        });

        if (!project) {
            return res.status(404).json({
                error: 'Não encontrado',
                message: 'Projeto não encontrado ou acesso negado.'
            });
        }

        res.json(project);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            error: 'Erro interno',
            message: 'Erro ao buscar detalhes do projeto.'
        });
    }
}

export async function updateProject(req: AuthRequest, res: Response) {
    try {
        const { id } = req.params;
        const { name, shortDescription, content, clientId, isEdited } = req.body;

        const existingProject = await prisma.project.findFirst({
            where: {
                id: String(id),
                userId: req.user.id
            }
        });

        if (!existingProject) {
            return res.status(404).json({
                error: 'Não encontrado',
                message: 'Projeto não encontrado ou acesso negado.'
            });
        }

        let validatedClientId = existingProject.clientId;
        if (clientId !== undefined) {
            if (clientId === null || clientId === '') {
                validatedClientId = null;
            } else if (typeof clientId === 'string') {
                const clientExists = await prisma.clientBrandKit.findFirst({
                    where: { id: clientId, userId: req.user.id },
                    select: { id: true }
                });
                if (clientExists) {
                    validatedClientId = clientExists.id;
                }
            }
        }

        let finalContent = content !== undefined ? content : existingProject.content;
        if (content !== undefined) {
            finalContent = await enforceWhiteLabelLimit(req.user.id, content);
        }

        const marksEdited =
            existingProject.isEdited ||
            Boolean(isEdited) ||
            content !== undefined ||
            (name !== undefined && name !== existingProject.name);

        const updatedProject = await prisma.project.update({
            where: { id: String(id) },
            data: {
                name: name !== undefined ? name : existingProject.name,
                shortDescription: shortDescription !== undefined ? shortDescription : existingProject.shortDescription,
                content: finalContent,
                clientId: validatedClientId,
                isEdited: marksEdited,
                editedAt: marksEdited ? new Date() : existingProject.editedAt,
            },
            include: {
                client: { select: { id: true, name: true, niche: true, whatsapp: true } },
                sessionFeedbacks: { orderBy: { sessionIndex: 'asc' } }
            }
        });

        res.json(updatedProject);
    } catch (error) {
        console.error(error);
        res.status(500).json({
            error: 'Erro interno',
            message: 'Erro ao atualizar projeto.'
        });
    }
}

export async function deleteProject(req: AuthRequest, res: Response) {
    try {
        const { id } = req.params;

        const existingProject = await prisma.project.findFirst({
            where: {
                id: String(id),
                userId: req.user.id
            }
        });

        if (!existingProject) {
            return res.status(404).json({
                error: 'Não encontrado',
                message: 'Projeto não encontrado ou acesso negado.'
            });
        }

        await prisma.project.delete({
            where: { id: String(id) }
        });

        res.json({ message: 'Projeto excluído com sucesso.' });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            error: 'Erro interno',
            message: 'Erro ao excluir projeto.'
        });
    }
}

export async function getDashboardStats(req: AuthRequest, res: Response) {
    try {
        const userId = req.user.id;

        const totalProjects = await prisma.project.count({
            where: { userId }
        });

        const lastUpdatedProject = await prisma.project.findFirst({
            where: { userId },
            orderBy: { updatedAt: 'desc' }
        });

        res.json({
            totalProjects,
            lastUpdatedProject
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({
            error: 'Erro interno',
            message: 'Erro ao buscar estatísticas do dashboard.'
        });
    }
}
