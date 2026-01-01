const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder } = require('discord.js');
const path = require('path');
const fs = require('fs');
const { jailedMembers } = require('./jail');
require('dotenv').config();

module.exports = {
    data: new SlashCommandBuilder()
        .setName('unjail')
        .setDescription('Release a member from jail')
        .addUserOption(option =>
            option.setName('member')
                .setDescription('Member to release from jail')
                .setRequired(true)
        )
        .addStringOption(option =>
            option.setName('reason')
                .setDescription('Reason for release')
                .setRequired(false)
        ),

    async execute(client, interactionOrMessage) {
        const isSlashCommand = interactionOrMessage.isCommand?.();
        const isMessage = !isSlashCommand && interactionOrMessage.content;
        const interaction = isSlashCommand ? interactionOrMessage : null;
        const message = isMessage ? interactionOrMessage : null;

        const reply = async (content, options = {}) => {
            if (interaction) {
                if (interaction.replied || interaction.deferred) {
                    return interaction.editReply(content);
                }
                return interaction.reply(content);
            } else {
                return message.reply(content);
            }
        };

        const settingsPath = path.join(__dirname, '..', 'setting.json');
        let settings;
        try {
            settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
        } catch (error) {
            return reply({ content: 'Error loading settings', ephemeral: true });
        }

        const commandSettings = settings.commands.unjail;

        if (!commandSettings.enabled) {
            return reply({ content: 'This command is currently disabled', ephemeral: true });
        }

        const member = interaction?.member || message?.member;
        const channel = interaction?.channel || message?.channel;
        const user = interaction?.user || message?.author;

        if (!member || !channel || !user) {
            return reply({ content: 'Cannot determine user information', ephemeral: true });
        }

        if (commandSettings.permissions.disabledRoleIds?.length > 0 && 
            member.roles.cache.some(role => commandSettings.permissions.disabledRoleIds.includes(role.id))) {
            return reply({ content: 'You dont have permission to use this command', ephemeral: true });
        }

        if (commandSettings.permissions.enabledRoleIds?.length > 0 && 
            !member.roles.cache.some(role => commandSettings.permissions.enabledRoleIds.includes(role.id))) {
            return reply({ content: 'You dont have permission to use this command', ephemeral: true });
        }

        if (commandSettings.permissions.enabledRoomIds?.length > 0 && 
            !commandSettings.permissions.enabledRoomIds.includes(channel.id)) {
            return reply({ content: 'This command cannot be used in this channel', ephemeral: true });
        }

        const botMember = await interactionOrMessage.guild.members.fetch(client.user.id);
        if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
            return reply({ content: '❌ I dont have permission to manage roles!', ephemeral: true });
        }

        let targetMember, reason;
        
        if (interaction) {
            await interaction.deferReply({ ephemeral: false });
            targetMember = interaction.options.getMember('member');
            reason = interaction.options.getString('reason') || 'No reason provided';
        } else {
            const content = message.content.trim();
            const args = content.split(/\s+/);
            
            const isAlias = commandSettings.aliases?.includes(args[0].toLowerCase());
            
            if (isAlias) {
                targetMember = message.mentions.members.first();
                reason = args.slice(2).join(' ') || 'No reason provided';
            } else if (args[0].startsWith(process.env.PREFIX)) {
                const commandName = args[0].slice(process.env.PREFIX.length).toLowerCase();
                if (commandName === 'unjail' || commandSettings.aliases?.includes(commandName)) {
                    targetMember = message.mentions.members.first();
                    reason = args.slice(2).join(' ') || 'No reason provided';
                }
            }
            
            if (!targetMember) {
                const usageExample = commandSettings.aliases?.[0] || 'unjail';
                return reply({ content: `❌ Please mention the member (example: ${usageExample} @user reason)` });
            }
        }

        if (!targetMember) {
            return reply({ content: '❌ Could not find this member', ephemeral: false });
        }

        if (!jailedMembers.has(targetMember.id)) {
            return reply({ content: '❌ This member is not jailed', ephemeral: false });
        }

        const jailRole = interactionOrMessage.guild.roles.cache.get(commandSettings.permissions.jail_role);
        if (!jailRole) {
            return reply({ 
                content: '❌ Jail role not found. Please check the settings', 
                ephemeral: true 
            });
        }

        try {
            const memberData = jailedMembers.get(targetMember.id);
            const originalRoles = memberData.roles || [];

            if (targetMember.roles.cache.has(jailRole.id)) {
                await targetMember.roles.remove(jailRole);
            }

            const addPromises = [];
            for (const roleId of originalRoles) {
                const role = interactionOrMessage.guild.roles.cache.get(roleId);
                if (role && !targetMember.roles.cache.has(roleId)) {
                    addPromises.push(targetMember.roles.add(role));
                }
            }

            await Promise.all(addPromises);

            const allChannels = interactionOrMessage.guild.channels.cache.filter(ch => ch.isTextBased());
            for (const channel of allChannels.values()) {
                if (channel.permissionOverwrites) {
                    try {
                        await channel.permissionOverwrites.delete(targetMember);
                    } catch (err) {}
                }
            }

            jailedMembers.delete(targetMember.id);

            await reply({ 
                content: `✅ Successfully released ${targetMember} from jail! ${reason ? `\n**Reason:** ${reason}` : ''}`, 
                ephemeral: false 
            });

        } catch (error) {
            await reply({ 
                content: '❌ Error while trying to release member from jail. Please check bot permissions.', 
                ephemeral: false 
            });
        }
    }
};